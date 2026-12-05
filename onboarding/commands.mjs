import { queuedCommand, queueLabel, commandPolicy, maxWaitSeconds } from './queue.mjs';
import { busyRefusal } from './busy.mjs';
import { spawn as spawnChild } from 'node:child_process';
import { writeSync } from 'node:fs';
import { join } from 'node:path';
import { createRedaction, credentialValues } from './redaction.mjs';
import { openPrivateLog } from './private-files.mjs';
import { approvedFailure, commandFailure } from './failures.mjs';
import { checkoutPath, stepDiagnostic } from './step-failure.mjs';
import { waitForReadiness } from './readiness.mjs';
import { drainRuntime } from './runtime-drain.mjs';
import { commandCustody } from './command-custody.mjs';
import { createProcessScope, inheritedScopeTokens, processScopeEnvironment } from './process-scope.mjs';
import { toolCommand } from './tool-command.mjs';
import { isWranglerMigrationApply, wranglerMigrationView } from './migration-progress.mjs';
import { labels } from './adapter-labels.mjs';
import { miniflareReuseEnv } from './miniflare-reuse.mjs';
import { isWranglerQuery, wranglerQueryView, viteDiagnosticsView, archiveReceiptView } from './command-diagnostics-view.mjs';

export async function createCommands(directory,state,{terminal=text=>writeSync(1,text),spawn=spawnChild,queue:queuePolicy,custodyToken,onWaiting,retryLocalMigrations=false,onMigrationRetry,onLocalMigrationFailure,filterViteWarnings=false,filterArchiveReceipts=false,logName='install.log'}={}) {
 const logPath=join(directory,logName), log=await openPrivateLog(logPath);
 let policy=queuePolicy?await commandPolicy().catch(async error=>{
  await log.close().catch(()=>{});
  throw error;
 }):{environment:{},close:async()=>{}};
 const redaction=createRedaction();redaction.addSecrets(credentialValues(process.env));
 const registerCustody=environment=>{
  const secrets=[];
  for(const name of ['RER_JOB_POLICY','RER_JOB_MEMBERSHIP'])if(environment?.[name]){
   secrets.push(environment[name]);try{const value=JSON.parse(environment[name]);secrets.push(value.token,value.owner?.token);}catch{}
  }
  redaction.addSecrets(secrets.filter(value=>typeof value==='string'));
 };
 registerCustody(process.env);registerCustody(policy.environment);redaction.addSecrets([custodyToken].filter(Boolean));
 const captures=new WeakMap(), active=new Set(), managed=new Set();
 const cleanups=new Map();
 let signal, closed=false, terminalClosed=false;
 const writeTerminal=text=>{
  if(terminalClosed)return;
  try{terminal(text);}catch(error){
   // A reader may close stdout while detached children are still ours. Keep
   // capture and cleanup alive; nonblocking backpressure only loses this write.
   if(error.code==='EPIPE')terminalClosed=true;
   else if(error.code!=='EAGAIN'&&error.code!=='EWOULDBLOCK')throw error;
  }
 };
 // `logText` is what the setup log keeps when a command's view shows less than it printed.
 const emit=(text,logText=text)=>{
  if(logText&&!closed)log.write(logText);
  if(!text)return;
  // Store a bounded text tail as lines; fragment writes do not multiply entries.
  const textTail=((state.logs||[]).join('\n')+text).slice(-65536);
  state.logs=textTail.split('\n').slice(-400);
  writeTerminal(text);
 };
 // A line that lists secret NAMES keeps each name whole: a name is not a secret, even when a value
 // equals it or one of its parts. The text around the names is redacted exactly as any other line.
 const redactBesideNames=(text,names)=>{
  const listed=[...new Set((names??[]).filter(name=>typeof name==='string'&&name))].sort((a,b)=>b.length-a.length);
  if(!listed.length)return redaction.redact(text);
  const pattern=new RegExp(`(?<![A-Za-z0-9_])(?:${listed.map(name=>name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')})(?![A-Za-z0-9_])`,'g');
  let result='',from=0;
  for(const match of text.matchAll(pattern)){result+=redaction.redact(text.slice(from,match.index))+match[0];from=match.index+match[0].length;}
  return result+redaction.redact(text.slice(from));
 };
 const report=(text,{names,logOnly=false}={})=>{
  const line=redactBesideNames(String(text),names)+'\n';
  emit(logOnly?'':line,line);
 };
 const failure=(label,detail={},capture)=>{
  const outcome=`exit ${detail.code??'none'}, signal ${detail.signal??'none'}`;
  const status=detail.reason==='cancel'?`cancelled (${outcome})`:detail.reason==='deadline'?`readiness deadline exceeded (${outcome})`:detail.error?`could not start${detail.errorCode?` (${detail.errorCode})`:''} (${outcome})`:outcome;
  const lines=(capture?.snapshot()||'').split('\n');if(lines.at(-1)==='')lines.pop();
  // The step, its command, exit code, last output and log, for callers that name a failed step.
  const step=stepDiagnostic({name:redaction.redact(String(label)),command:capture?.display,exitCode:detail.code,signal:detail.signal,output:lines,log:redaction.redact(checkoutPath(capture?.cwd,logPath)),elapsedMs:capture?.started?Date.now()-capture.started:undefined});
  if(step.diagnosis)step.diagnosis=step.diagnosis.map(line=>redaction.redact(line));
  return Object.assign(commandFailure(`${redaction.redact(String(label))}: ${status}.${detail.lastHealth?` Last health: ${redaction.redact(String(detail.lastHealth))}.`:''}\nCommand: ${capture?.display ?? '(none: the step failed inside rer)'}${step.diagnosis?`\n${step.diagnosis.join('\n')}`:''}\nLast output (up to 40 lines):\n${lines.length?lines.slice(-40).join('\n'):'(no output)'}\nLog: ${redaction.redact(logPath)}`,{childExitCode:detail.code,signal:detail.signal,step}),{childExitCode:detail.code,signal:detail.signal,...(capture?.cause ? {cause:capture.cause} : {})});
 };
 const track=(label,child,groupLeader,view)=>{
  if(captures.has(child))return child;
  const compactLog=view?.compactLog;
  if(filterViteWarnings)view=viteDiagnosticsView(view);
  if(filterArchiveReceipts)view=archiveReceiptView(view);
  let resolveClose,resolveError,resolveExit;
  const capture={tail:'',started:Date.now(),scope:signal,closed:new Promise(resolve=>{resolveClose=resolve;}),failed:new Promise(resolve=>{resolveError=resolve;}),exited:new Promise(resolve=>{resolveExit=resolve;})};
  // Only a child rer spawned detached leads its own group; any other child is stopped through its handle.
  capture.custody=groupLeader?commandCustody(child):undefined;
  // Redact in arrival order across both descriptors: their concatenation is what
  // reaches the shared page, disk and terminal sinks.
  // A command's view (see migration-progress.mjs) shortens what the terminal, page and
  // failure tail show. Setup's local migration tables are enabled just to infer
  // a failure's filename, so its log keeps the same compact progress view.
  const filter=redaction.stream(text=>{const shown=view?view.write(text):text;capture.tail=(capture.tail+shown).slice(-32768);emit(shown,compactLog?shown:text);});
  capture.snapshot=()=> (capture.tail+filter.snapshot()).slice(-32768);
  const sources=[child.stdout,child.stderr].filter(Boolean),data=chunk=>filter.write(chunk);
  for(const source of sources)source.on('data',data);
  let error,finished=false;
  child.once('error',cause=>{error=true;capture.cause=cause;capture.errorCode=/^[A-Z_]{2,40}$/.test(cause?.code??'')?cause.code:undefined;resolveError({error:true,errorCode:capture.errorCode});});
  const exited=(code,terminationSignal)=>{capture.exitResult={code,signal:terminationSignal,error,errorCode:capture.errorCode};resolveExit(capture.exitResult);};
  child.once('exit',exited);
  const finish=(code,terminationSignal)=>{
   if(finished)return;finished=true;
   clearTimeout(capture.stopTimer);
   child.removeListener('exit',exited);if(!capture.exitResult)exited(code,terminationSignal);
   for(const source of sources)source.removeListener('data',data);
   filter.end();
   if(view){const rest=view.end({code,signal:terminationSignal,error});capture.tail=(capture.tail+rest).slice(-32768);emit(rest,compactLog?rest:'');Object.assign(state,view.facts?.());}
   active.delete(child);if(!capture.custody)managed.delete(child);resolveClose({code,signal:terminationSignal,error,errorCode:capture.errorCode});
  };
  child.once('close',finish);
  captures.set(child,capture);
  if(child.exitCode!=null||child.signalCode!=null){
   // A late registration cannot rely on another close event or claim process
   // custody. Retain bytes already buffered at this observation boundary.
   for(const source of sources){let chunk;while((chunk=source.read())!==null){} }
   finish(child.exitCode,child.signalCode);
  }else {active.add(child);managed.add(child);}
  if(capture.custody)managed.add(child);
  return child;
 };
 const stopCommand=child=>{
  const capture=captures.get(child);
  if(!capture||!managed.has(child))return Promise.resolve();
  if(capture.stopping)return capture.stopping;
  capture.stopping=(async()=>{
   let drainFailure;
   if(capture.runtimeDrain&&active.has(child)){
    try{await drainRuntime(child);}catch(error){drainFailure=error;}
   }
   if(capture.custody)await capture.custody.stop();
   else if(active.has(child)){
    // Windows, injected test children and a child rer did not spawn itself
    // lead no group of rer's: their ChildProcess handle is the authority.
    child.kill?.('SIGTERM');
    capture.stopTimer=setTimeout(()=>{if(active.has(child))child.kill?.('SIGKILL');},1000);
    capture.stopTimer.unref();
   }
   await capture.closed;
   capture.removeCancellation?.();
   if(drainFailure)throw drainFailure;
   managed.delete(child);
  })();
  // Abort listeners cannot await. Preserve failures for run/stop/close callers.
  void capture.stopping.catch(()=>{});
  return capture.stopping;
 };
 const stopCommands=async commandScope=>{
  const children=[...managed].filter(child=>!commandScope||captures.get(child).scope===commandScope);
  const stopping=children.map(stopCommand);
  if(process.platform==='linux'){
   const outcomes=await Promise.allSettled(stopping);
   const failures=outcomes.filter(outcome=>outcome.status==='rejected').map(outcome=>outcome.reason);
   if(failures.length===1)throw failures[0];
   if(failures.length>1){
    const error=commandFailure(failures.map(failure=>String(failure?.message??failure)).join(' '));
    error.livePids=[...new Set(failures.flatMap(failure=>failure?.livePids??[]))];
    throw error;
   }
  }else await Promise.all(stopping);
  for(const [scope, actions] of [...cleanups])if(!commandScope||scope===commandScope){cleanups.delete(scope);for(const action of actions)await action();}
 };
 const spawnCommand=(label,command,args=[],options={})=>{
  if(closed)throw failure(label,{error:true});
  redaction.addSecrets(credentialValues(options.env));
  registerCustody(options.env);
  // An adapter that announces a step and then runs its command under the same
  // label must not show that label twice.
  const announced=redaction.redact(String(label)),repeated=state.step===announced;
  state.step=announced;if(!repeated)report(label);
  // Name the executable by default; only a caller's explicit safe display may
  // include arguments. Raw argv can contain private positional values.
  const {signal:providedSignal,afterCommand,onChild,heavy,phase,display,view,runtimeDrain,...native}=options;
  const commandSignal=signal&&providedSignal?AbortSignal.any([signal,providedSignal]):providedSignal||signal;
  if(commandSignal?.aborted)throw failure(label,{reason:'cancel'});
  const ownershipScope=createProcessScope();redaction.addSecrets([ownershipScope.token,...inheritedScopeTokens(process.env),...inheritedScopeTokens(native.env)]);
  const [program,argv]=toolCommand(command,args,native.env??process.env,native.cwd??process.cwd());
  let child;
  try { child=spawn(program,argv,{...native,env:processScopeEnvironment(ownershipScope,{...(native.env??process.env),...policy.environment,...(custodyToken?{RER_ONBOARDING_PROCESS_OWNER:[...inheritedScopeTokens(native.env??process.env),custodyToken].join(',')}:{})}),shell:false,detached:process.platform!=='win32',stdio:[Array.isArray(native.stdio)?native.stdio[0]:'ignore','pipe','pipe',...(native.stdio?.includes('ipc')?['ipc']:[])]}) }
  catch (error) {
   // Native synchronous spawn failures can omit their executable. Retain the
   // original cause and executable, never argv, for the CLI diagnostic.
   if (/^spawn(?: |$)/.test(error.syscall ?? '') && !error.path) error.path = program;
   throw error;
  }
  onChild?.(child);
  track(label,child,process.platform!=='win32',view?.());
  Object.assign(captures.get(child),{runtimeDrain,cwd:native.cwd??process.cwd(),display:redaction.redact(String(display??command))});
  const cancel=()=>{void stopCommand(child);};
  commandSignal?.addEventListener('abort',cancel,{once:true});if(commandSignal?.aborted)cancel();
  const capture=captures.get(child);capture.removeCancellation=()=>commandSignal?.removeEventListener('abort',cancel);
  if(!capture.custody)void capture.closed.then(capture.removeCancellation);
  return child;
 };
 const runOnce=async(label,command,args,options)=>{
   if(queuePolicy && options.heavy !== false) {
    let queuedChild;
    const commandSignal=signal&&options.signal?AbortSignal.any([signal,options.signal]):options.signal||signal;
    const result = await queuedCommand(command,args,{...options,verb:queuePolicy.verb,signal:commandSignal,originalCI:policy.ci,
     label:await queueLabel(options.cwd??process.cwd(),queuePolicy.verb,options.phase??'command'),report,onWaiting,maxWait:queuePolicy.maxWait,queueOptions:queuePolicy.sampler?{sampler:queuePolicy.sampler}:undefined,
     spawn:(program,argv,native)=>(queuedChild=spawnCommand(label,program,argv,{...native,onChild:options.onChild,display:options.display,view:options.view})),cleanup:async(child,result)=>{await stopCommand(child);await options.afterCommand?.(result);}});
    if(result?.timedOut)throw busyRefusal({...result,reason:redaction.redact(String(result.reason))},{verb:queuePolicy.verb,maxWait:queuePolicy.maxWait??maxWaitSeconds});
    if(result){if(result.code!==0)throw failure(label,result,captures.get(queuedChild));return result;}
   }
   let child;try{child=spawnCommand(label,command,args,options);}catch(error){throw failure(label,options.signal?.aborted||signal?.aborted?{reason:'cancel'}:{error:true},{cause:error,display:redaction.redact(String(options.display??command)),cwd:options.cwd,snapshot:()=>''});}
   const capture=captures.get(child);
   // Start cleanup at exit: inherited pipes can hold close open indefinitely.
   // Only run's bounded command ends here; spawn's app stays owned until stop.
   if(capture.custody){await capture.exited;await stopCommand(child);}
   const result=await capture.closed;
   const cancelled=options.signal?.aborted||capture.scope?.aborted;
   if(result.code!==0||result.signal||result.error||cancelled)throw failure(label,{...result,...(cancelled?{reason:'cancel'}:{})},capture);
   return child;
 };
 return {
  async configureQueue(value){if(!queuePolicy){queuePolicy=value;policy=await commandPolicy();registerCustody(policy.environment);}},
  addSecrets:redaction.addSecrets, redact:redaction.redact, redactionStream:redaction.stream, report, logPath, track, stopCommands,
  ownCleanup(scope,action){const actions=cleanups.get(scope)??[];actions.push(action);cleanups.set(scope,actions);},
  setCommandSignal(value){signal=value;},
  spawn:spawnCommand,
  // keepCleanups: a child replaced in the same attempt (a startup retry) keeps its scope's
  // cleanups, such as the installer's checkout lock, for the child that replaces it.
  async stop(child,{keepCleanups=false}={}){await stopCommand(child);await captures.get(child)?.closed;const scope=captures.get(child)?.scope;if(!keepCleanups&&![...managed].some(other=>captures.get(other).scope===scope)){const actions=cleanups.get(scope)??[];cleanups.delete(scope);for(const action of actions)await action();}},
  async run(label,command,args=[],options={}) {
   const local = isWranglerMigrationApply(command,args,{localOnly:true});
   // A local migration command, the seed's own or Wrangler's, keeps one workerd for all its migrations (miniflare-reuse.cjs).
   if(label===labels.migrate||local)options={...options,env:miniflareReuseEnv(options.env??process.env)};
   if(options.view)return runOnce(label,command,args,options);
   const log=redaction.redact(checkoutPath(options.cwd??process.cwd(),logPath));
   if(isWranglerQuery(command,args))return runOnce(label,command,args,{...options,view:()=>wranglerQueryView({log})});
   if(!isWranglerMigrationApply(command,args))return runOnce(label,command,args,options);
   // The progress view consumes the table. Even a seed that suppresses
   // Wrangler's table needs its migration names and completed rows on failure.
   const compactLog=local && Boolean(onLocalMigrationFailure);
   if(compactLog) options={...options,env:{...options.env,WRANGLER_LOG:'log'},display:options.display??'wrangler d1 migrations apply --local'};

   let migration;
   const apply=async()=>{
    const result=await runOnce(label,command,args,{...options,view:()=>{migration=wranglerMigrationView({log,compactLog});return migration;}});
    if(local)onLocalMigrationFailure?.();
    return result;
   };
   const retainFailure=error=>{
    const diagnostic=approvedFailure(error);
    if(local && diagnostic?.step && !signal?.aborted && !options.signal?.aborted)onLocalMigrationFailure?.(diagnostic,migration?.stoppedOn());
    throw error;
   };
   try { return await apply(); }
   catch(error) {
    if(!retryLocalMigrations||!local||
     error.childExitCode!==1||error.signal||signal?.aborted||options.signal?.aborted||!migration?.retryable())return retainFailure(error);
   }
   // Local Wrangler batches each migration with its d1_migrations INSERT in
   // one Miniflare transaction. The new process rereads that ledger before applying.
   const first=migration.facts().migrationsApplied;
   const message='Wrangler reported an internal error. Retrying local database migrations once.';
   report(message,{logOnly:Boolean(onMigrationRetry)});
   onMigrationRetry?.(message);
   const result=await apply().catch(retainFailure);
   state.migrationsApplied+=first;
   return result;
  },
  async waitForReady(label,child,health,options={}) {
   state.step=redaction.redact(String(label));track(label,child);const capture=captures.get(child);
   const readinessSignal=signal&&options.signal?AbortSignal.any([signal,options.signal]):options.signal||signal;
   return waitForReadiness(label,child,health,{...options,signal:readinessSignal},capture,report,(step,detail)=>failure(step,detail,capture));
  },
  // The log and the queue policy socket close even when a child's stop fails: an
  // open policy socket keeps this process alive after its command has finished.
  async closeCommands(){try{await stopCommands();}finally{if(!closed){closed=true;try{await log.close();}finally{await policy.close();}}}}
 };
}

