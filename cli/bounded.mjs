import {interruptedCommand,mutatingDeploy} from './deploy-outcome.mjs';
import {deployAgain} from './deploy-inputs.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {shared} from './shared.mjs';
import {checkoutArgs} from './parse.mjs';
import {RerError} from './errors.mjs';

// Admit the complete bounded workflow before it can acquire checkout custody. rer size's installs queue as verify does.
// The child re-enters the same dispatcher with validated live queue membership.
// Hold the child's semantic outcome until queue and process custody are released.
// Child diagnostics remain captured/redacted on stderr. Long-lived servers never
// enter this boundary.
export async function boundedCommand(project,options,argv,out){
 if(!['install','setup','build','verify','deploy','export','import','size'].includes(options.verb))return null;
 // Applying, limiting or ending a Business pairing builds nothing: a few provider calls under the deploy record's own lock, never a heavy job.
 if(options.verb==='deploy'&&(options.pair||options.unpair||options.business))return null;
 const {commandPolicy,queuedCommand,queueLabel,maxWaitSeconds}=await shared('queue.mjs');
 const {localOperationMessage}=await shared('local/operation.mjs');
 const childArgs=checkoutArgs(argv,options,project.root);
 const directory=await mkdtemp(join(tmpdir(),'rer-bounded-'));
 let started=false,policy,store,result,finalEvent,errorEvent,buffer='';const unclosed=[];
 const cancellation=new AbortController();
 const handlers=new Map(['SIGINT','SIGTERM'].map(name=>[name,()=>cancellation.abort(name)]));
 for(const [name,handler] of handlers)process.on(name,handler);
 try{
  policy=await commandPolicy();
  const {createCommands}=await shared('commands.mjs');
  store=await createCommands(directory,{logs:[]},{terminal:()=>{}});
  result=await queuedCommand(process.execPath,['--',fileURLToPath(new URL('../bin/rer.mjs',import.meta.url)),...childArgs],{
   cwd:project.root,verb:options.verb==='size'?'verify':options.verb,signal:cancellation.signal,stdio:[!options.json&&!options.nonInteractive?'inherit':'ignore','pipe','pipe'],originalCI:policy.ci,env:{...process.env,...policy.environment,PWD:project.root,RER_BOUNDED_OUTPUT:'1'},
   label:await queueLabel(project.root,options.verb,'workflow'),report:text=>out.progress(store.redact(text)+'\n'),onWaiting:options.json?details=>out.event('waiting',details):undefined,
   spawn:(command,args,native)=>{
    const child=store.spawn('Running bounded workflow',command,args,native);
    started=true;
    const stderr=store.redactionStream(text=>out.progress(text));
    child.stderr.on('data',chunk=>stderr.write(chunk));child.stderr.once('end',()=>stderr.end());
    child.stdout.on('data',chunk=>{buffer+=chunk;let end;while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
     let event;try{event=JSON.parse(line);}catch{}
     if(event?.version===1&&event.verb===options.verb){
      if(event.event==='result')finalEvent=event;
      else if(event.event==='error')errorEvent=event;
      else if(event.event==='waiting'&&event.phase==='local-operation'&&event.localOperation)out.localOperationWait(localOperationMessage(project.root,event.localOperation,store.redact)+'\n');
      else out.human(store.redact(JSON.stringify(event)));
     }else if(!options.json)out.human(store.redact(line));
    }});
    child.stdout.once('end',()=>{if(buffer&&!options.json)out.human(store.redact(buffer));buffer='';});return child;
   },
   cleanup:async child=>{
    await store.stop(child);
    if(project.profile==='first-party'){
     const {recoverInterrupted}=await shared('local/recovery.mjs');
     // Another live workflow owns its private originals until it releases the lock.
     const held = await recoverInterrupted(project.root, undefined, { wait: false }).catch(error => {
      if (error.code !== 'LOCAL_OPERATION_BUSY') throw error;
     });
     await held?.release();
    }
   }
  }).catch(error=>{
   // The workflow already reported its outcome; only stopping its process group
   // failed. Keep that outcome, and say so, instead of losing it.
   if(!finalEvent||cancellation.signal.aborted){
    if(!started||!mutatingDeploy(options))throw error;
    return {code:1,supervisorEnded:true,cleanupUnknown:true,error:'The bounded deploy ended without a confirmed result. Local cleanup could not confirm that all owned children stopped.'};
   }
   unclosed.push(error);return {code:finalEvent.exitCode};
  });
 }finally{
  // Every closer runs: a policy socket left listening keeps this process alive.
  for(const close of [()=>store?.closeCommands(),()=>policy?.close(),()=>rm(directory,{recursive:true,force:true})]){try{await close();}catch(error){unclosed.push(error);}}
  for(const [name,handler] of handlers)process.off(name,handler);
 }
 if(unclosed.length&&!cancellation.signal.aborted)out.progress(`Local cleanup could not confirm that every helper process stopped (${unclosed.map(error=>store?.redact?.(String(error?.message))??'unknown cause').join('; ')}). The ${options.verb} itself finished.\n`);
 const termination=cancellation.signal.aborted?cancellation.signal.reason:undefined;
 if(!result&&!termination)return null;
 const exitCode=termination?(termination==='SIGINT'?130:143):result.code;
 if(termination){
  const stopped=result?.cleanupUnknown||unclosed.length
   ? `Stopped by ${termination}. Local cleanup could not confirm that all owned children stopped.`
   : `Stopped by ${termination} after owned children were stopped.`;
  out.error(new RerError('cancelled',started?interruptedCommand(options,stopped,deployAgain(options),project.adapter):stopped,exitCode));
  out.result(false,exitCode);
 }else if(result.timedOut){
  const {busyMessage}=await shared('busy.mjs');
  out.error(new RerError('safety_refusal',busyMessage({...result,reason:store.redact(String(result.reason))},{verb:options.verb,maxWait:maxWaitSeconds}),exitCode));
  out.result(false,exitCode);
 }else if(finalEvent&&finalEvent.exitCode===exitCode){
  if(errorEvent){
   let deployment={};
   try{deployment=JSON.parse(store.redact(JSON.stringify({environment:errorEvent.environment,availableDeployments:errorEvent.availableDeployments,step:errorEvent.step,...(!options.json&&errorEvent.humanMessage?{humanMessage:errorEvent.humanMessage}:{})})));}catch{}
   // A setup refused for a held checkout still names its stage and resume command.
   const message = exitCode === 4 && errorEvent.localOperation
    ? localOperationMessage(project.root, errorEvent.localOperation, store.redact) + (errorEvent.setupAttempt ? '\n' + store.redact(errorEvent.setupAttempt) : '')
    : store.redact(errorEvent.message);
   out.error(new RerError(errorEvent.code,message,exitCode,deployment));
  }
  const {version,verb,event,ok,exitCode:childExit,...details}=finalEvent;
  // Redaction can cut through a value that matches a credential; the outcome stands without its details.
  let shown;try{shown=JSON.parse(store.redact(JSON.stringify(details)));}catch{shown={};}
  out.result(exitCode===0,exitCode,shown);
 }else{
  const cause=result.supervisorEnded?store.redact(result.error):'Bounded command ended before its result; owned children and private files were recovered.';
  const error=new RerError('command_failed',interruptedCommand(options,cause,deployAgain(options),project.adapter),exitCode||1);
  if(mutatingDeploy(options)&&!options.json)out.human('Deployment outcome unknown. Keep the deployment record; the message below says how to finish.');
  out.error(error);out.result(false,error.exitCode);return {exitCode:error.exitCode};
 }
 return {exitCode};
}
