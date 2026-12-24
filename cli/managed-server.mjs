import { rerInvocation, shared } from './shared.mjs';
import { launchSummary } from './run-transfers.mjs';
import { MEMBER_KEY_NOTE,memberKeyLink,readyLine,readySummary } from './ready-summary.mjs';
import { ownerEntryReady } from './owner-entry-ready.mjs';
import { scaled } from './load-scale.mjs';
import { nativeOwnerEntry } from './native-owner-entry.mjs';
import { prepareLiveModels } from './ai-local.mjs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {rm} from 'node:fs/promises';
import { declaresJourney,serverRegistry } from './server-registry.mjs';
import { beginRun,forgetEndedRun,lifetimeNote,mailNote,quietLimit } from './local-run.mjs';
import { activityClock } from './server-activity.mjs';
import { runtimeFrontDoor } from './runtime-front-door.mjs';
import { helperPorts } from './helper-port.mjs';
import {serverResources} from './server-resources.mjs';
import { productionBuild } from './preview-cache.mjs';
import {localSettingKeys} from './settings.mjs';
import { availablePort,selectedOrigin,stateSafety,refuseLegacyProcess } from './local.mjs';
import { tools } from './inspect.mjs';
import { invalid,missing,refuse,RerError,lifecycleError } from './errors.mjs';
import { processInfo } from '../modules/job-queue/processes.mjs';
import { declaredCrons,runScheduled } from './scheduled.mjs';
import { demoGuarded,demoPreflight } from './demo.mjs';
import { readDevKey,requireDevKey,refuseManagedInstallation,resolvePersona,openUrl,personaOpenUrl,entryRedeemsPersona } from './dev-identity.mjs';
import { announceDoorRoute,claimSavedName,moveCheckout,routeRunning,verifyDoorFor } from './door-mode.mjs';
import { warmDocumentRender, WARMUP_PATH } from './render-warmup.mjs';
import { contained } from './project.mjs';
import { origin } from './parse.mjs';

const devStartReceipt = '.rer/local/dev-started';
const ownerOpenReceipt = '.rer/local/open-url';

// A busy default port moved this run; the detached launcher relays the same line.
export function portMoved(out,json,{port,busyPort,url}){
 if(json)out.event('port',{port,busyPort,url});
 else out.human(`Port ${busyPort} is in use, so this run serves on ${url}. The checkout keeps port ${busyPort}; ${rerInvocation()} dev --port ${port} moves it.`);
}

// Dev opens through the local identity exchange. Preview serves production output.
// `notes` (localNotes) are what holds for every local copy: how long it runs, what ends it, and that it sends no email.
export async function ready(out,url,dev,json=false,siteUrl,demo,root,ownerOpenUrl,notes=[]){
 if(json){out.event('ready',{url,...(dev?{signedInAs:dev.signedInAs??null,openUrl:dev.openUrl}:{}),...(ownerOpenUrl?{ownerOpenUrl}:{}),...(siteUrl?{siteUrl}:{}),...(demo?{demo}:{}),...(notes.length?{notes}:{})});return;}
 if (root) {
  for (const line of readySummary({ url, ...dev, siteUrl, notes })) out.human(line);
  for (const line of await launchSummary(root)) out.human(line);
  out.human('Details for tools and troubleshooting:');
 } else for (const line of [readyLine({ url, openUrl: dev?.openUrl }), ...notes]) out.human(line);
 out.human(`RER_READY ${url}`);
 if(dev){
  if(dev.signedInAs)out.human(`RER_SIGNED_IN ${dev.signedInAs}`);
  else if(dev.ownerLeft)out.human(`No active owner remains in this app. Use ${rerInvocation()} dev --as PERSONA with an active operator, or ${rerInvocation()} reset --yes and ${rerInvocation()} setup for a new owner.`);
  out.human(`RER_OPEN ${dev.openUrl}`);
  if (!root && !dev.native) out.human(new URL(dev.openUrl).hash.includes('rer-persona=') ? 'Open that link on this computer within 15 minutes; it signs in only that account. Never share it.' : "Open that link on this computer. Its fragment holds this checkout's dev key, which the page keeps only as a cookie; never share the link.");
  if (!root && memberKeyLink(dev.openUrl)) out.human(MEMBER_KEY_NOTE);
 }
 // A native owner link of its own (demo) gets its own line; one that is the RER_OPEN link is not printed again.
 if(ownerOpenUrl){if(ownerOpenUrl!==dev?.openUrl)out.human(`RER_OWNER_OPEN ${ownerOpenUrl}`);out.human(ownerOpenUrl===dev?.openUrl?'The RER_OPEN link is single-use native owner entry: open it on this computer within 15 minutes. It is not saved.':'Native owner entry: open on this computer once within 15 minutes. The link is not saved.');}
 if(siteUrl){if(!root)out.human(`Site: ${siteUrl}`);out.human(`RER_SITE ${siteUrl}`);}
 if(demo){out.human(`RER_DEMO_ENDS_ON_STOP ${demo.state}`);out.human(`This demo runs on its own data in that folder, which is deleted when it stops: ${rerInvocation()} demo --stop, Ctrl-C, or at its end (${demo.ends.slice(11,16)}). Public reads and checks run for real. This checkout's own data is untouched.`);out.human(`Owner fences are lifted in this demo: what a real install refuses until its owner acts (the seed's own fences, payments, mail, sign-in proof) passes here, so prove a company's path on ${rerInvocation()} dev without --demo.`);}
}
export async function managedServer(project,options,out,{clock={}}={}){
 const registry=await serverRegistry(project.root),controller=new AbortController();
 // A demo registers as its own mode: `rer dev --stop` never stops it by accident.
 const mode=options.demo?'demo':options.verb;
 let store,operation,proxy,activity,appExit,termination,reason,cleanupPromise,finished,selected,cleaned,site,demo,demoEnd,ownerEntry,forwarding=false,startup,lifetime,endRun;
 const onStartupPhase=(phase,message)=>{
  if(options.verb!=='dev'||startup?.phase===phase&&startup?.message===message)return;
  startup={phase,message};
  if(options.json)out.event('startup',startup);
  else out.progress(`Dev startup (${phase}): ${message}\n`);
 };
 const sayWait=message=>options.json?out.event('startup',{phase:'ready probe',message}):out.progress(`${message}\n`);
 const scheduling=new AbortController();
 let activityWrites=Promise.resolve(),pendingActivity,activityWriting=false,infrastructureFailure;
 function recordActivity(fields){
  pendingActivity=fields;if(activityWriting)return;activityWriting=true;
  activityWrites=(async()=>{while(pendingActivity){const latest=pendingActivity;pendingActivity=undefined;await registry.updateActivity(latest);}})().catch(error=>{infrastructureFailure=error;void stop('activity bookkeeping failed');}).finally(()=>{activityWriting=false;if(pendingActivity)recordActivity(pendingActivity);});
 }
 const stopped=new Promise(resolve=>{finished=resolve;});
 const cleanupDone=new Promise(resolve=>{cleaned=resolve;});
 // Every closer runs. A helper that cannot be confirmed stopped (in a container
 // with no init, an exited child nothing reaps stays in its group) must not keep
 // the checkout's operation lock, the registry entry or the stop reply: a stop
 // that never answered made the stopping rer parse an empty reply (SyntaxError).
 let closingProxy;
 const closeProxy=()=>proxy&&(closingProxy??=proxy.close());
 const unclosed=[],livePids=new Set();
 const cleanup=()=>cleanupPromise??=(async()=>{
  scheduling.abort();clearTimeout(demoEnd);activity?.close();
  for(const close of [closeProxy,()=>site?.close(),()=>ownerEntry?.close(),()=>store?.closeCommands(),()=>demo&&!unclosed.length&&rm(demo.state,{recursive:true,force:true}),()=>operation?.release()]){
   try{await close();}catch(error){
    for(const pid of error?.livePids??[])livePids.add(pid);
    const text=String(error?.message??error);
    unclosed.push((store?store.redact(text):text).split('\n')[0].replace(/\.$/,''));
   }
  }
 })();
 const stop=async why=>{
  reason??=why;
  scheduling.abort();
  // Release public sockets (including upgraded connections) before the
  // serving owner drains them. cleanup awaits this same close on every exit.
  void closeProxy()?.catch(()=>{});
  controller.abort();finished();await cleanupDone;
  return unclosed.length?{unclosed,...(livePids.size?{livePids:[...livePids]}:{})}:{};
 };
 const handlers=new Map(['SIGINT','SIGTERM'].map(name=>[name,()=>{termination=name;void stop(name);} ]));
 for(const [name,handler]of handlers)process.on(name,handler);
 try{
  if(options.stop){await registry.stop(mode,options);if(!options.demo)await forgetEndedRun(project.root);return {};}
  controller.signal.throwIfAborted();
  if(options.door||options.direct)await moveCheckout(project,options,out,registry,controller.signal);
  const devIdentity=project.adapter.devIdentity;
  if(options.as!==undefined&&!(devIdentity&&options.verb==='dev'))throw invalid('--as needs a seed that declares devIdentity.');
  let devKey=devIdentity?await readDevKey(project.root):null;
  let current=await registry.existing(mode,options);
  if(!current){
   const reservation=await registry.reserve(mode,options);
   current=reservation.existing;
  }
  if(current){
   // Resolve a competing reservation through the same explicit-option check.
   current=await registry.existing(mode,options);
   const running=await registry.waitReady(current,controller.signal);
   await registry.existing(mode,options);
   if(options.verb==='dev' && (running.models??'fake')!==(options.models??'fake'))throw refuse('Stop the running dev server before changing --models mode.');
   if(options.modelsService)throw refuse('Stop the running dev server before saving live-dev credentials.');
   // A door-mode server is probed on its own proxy, never through the door.
   await claimSavedName(project,running.url);
   await routeRunning(running);
   const {appFetch}=await shared('app-fetch.mjs');
   const response=await appFetch(running.url+'/health',{headers:{'x-rer-probe':running.probe},signal:AbortSignal.timeout(scaled(5000))});
   if(!response.ok || (await response.json()).status!=='ok')throw refuse('Registered application failed health verification. Stop it before retrying.');
   if(devIdentity)devKey=await requireDevKey(project.root);
   // A key is sent (or printed) for a door origin only once the door proves it is ours.
   if(devIdentity)await verifyDoorFor(running.url);
   const ownerOpenUrl=await namingWait(sayWait,()=>checkedNativeEntry(project.root,()=>registry.ownerEntry(running).then(value=>value.ownerOpenUrl),controller.signal,undefined,running.startupLog));
   const dev=devIdentity&&options.verb==='dev'&&await namingWait(sayWait,()=>devReady(project.root,running.url,devKey,options,controller.signal,undefined,running.startupLog));
   await emitReady(out,options,project,running.url,dev,running.siteUrl,running.demo,ownerOpenUrl,running.lifetime);return {reused:true};
  }
  await registry.serve(async action=>{
   if(action==='status')return {...activity?.snapshot(),forwarding,url:selected?.url,probe:proxy?.probe,siteUrl:site?.url,demo,lifetime,startupLog:store?.logPath};
   if(action==='owner-entry')return ownerEntry?{ownerOpenUrl:ownerEntry.issue()}:{};
   if(action==='stop')return stop('explicit stop');
   throw Error('Unknown management operation');
  });
  await stateSafety(project);
  const {localOperation}=await shared('local/operation.mjs');
  try {
   operation = await localOperation(project.root, undefined, { action: mode, signal: controller.signal, progress: text => out.localOperationWait(text) });
  } catch (error) { throw refuse(error.message); }
  const ownership=await refuseLegacyProcess(project,{verb:options.verb,operation,isolated:options.demo});
  if(ownership?.lockProof)out.progress('Local process inspection did not answer; continuing with the exclusive checkout launch lock.\n');
  const {recoverInterrupted}=await shared('local/recovery.mjs');await recoverInterrupted(project.root,operation);
  const {loadInstallerSeed}=await shared('setup-manifest.mjs');
  const seed=project.adapter.setup?await loadInstallerSeed(project.root,project.adapter):undefined;project.setupManifest=seed?.manifest;
  const keys=localSettingKeys(project);
  selected=await selectedOrigin(project,options);
  if(!selected.door){
   onStartupPhase('bind',`Checking port ${selected.port} on ${selected.host}.`);
   // Without --port, a busy port moves this run only; the saved origin stays.
   const port=await availablePort(selected.host,selected.port,{root:project.root,saved:!selected.explicitPort&&selected.savedOrigin!==undefined,verb:options.verb,move:!selected.explicitPort});
   if(port!==selected.port){
    const url=origin(selected.host,port);
    portMoved(out,options.json,{port,busyPort:selected.port,url});
    selected={...selected,port,url};
   }
   startup=undefined;
  }
  if(!selected.vars[keys.email])throw missing(`Local prerequisite ${keys.email}: found unset; expected set; run ${rerInvocation()} setup.`);
  if(devIdentity&&!devKey)devKey=await requireDevKey(project.root);
  if(devIdentity&&['dev','preview'].includes(options.verb))refuseManagedInstallation(selected.vars,process.env);
  if(options.demo)demo=await demoPreflight(project,selected.vars,options.idleTimeout);
  const prerequisites=async()=>{
   if(demo||!project.adapter.localPrerequisites)return;
   const result=await project.adapter.localPrerequisites({root:project.root,vars:selected.vars,email:selected.vars[keys.email],demo:false});
   if(result===true)return;
   // Older adapters can still return false; named failures carry only safe values.
   const {field,found,expected}=result||{field:'localPrerequisites',found:'false',expected:'true'};
   throw missing(`Local prerequisite ${field}: found ${found}; expected ${expected}; run ${rerInvocation()} setup.`);
  };
  if(options.verb!=='dev')await prerequisites();
  await registry.update({url:selected.url,host:selected.host,port:selected.port,models:options.models??'fake'});
  const {privateDirectory}=await shared('private-files.mjs');
  if(!demo)await privateDirectory(project.root,['.wrangler','state']);
  const directory=await privateDirectory(project.root,['.seed','installer',...(process.env.RER_ONBOARDING_PROCESS_OWNER?[`commands-${process.pid}`]:[])]);
  const {createCommands}=await shared('commands.mjs');const state={logs:[]};
  store=await createCommands(directory,state,{terminal:text=>out.progress(text),onWaiting:options.json?details=>out.event('waiting',details):undefined,custodyToken:registry.custodyToken(),
   retryLocalMigrations:options.verb==='dev',onMigrationRetry:options.json?message=>out.event('migration-retry',{message}):undefined,
   queue:{verb:options.verb,originalCI:process.env.CI==='true'}});
  store.state=state;store.step=async label=>store.report(label);store.phase=async phase=>{state.phase=phase;};store.setCommandSignal(controller.signal);
  store.setupManifest=seed?.manifest;if(devKey)store.addSecrets([devKey]);
  onStartupPhase('install','Checking the tools needed to start the app.');
  await tools(project.root,store,controller.signal);
  startup=undefined;
  if(demo)demoEnd=setTimeout(()=>void stop('demo ended'),Math.min(Date.parse(demo.ends)-Date.now(),2**31-1));
  const crons=project.adapter.scheduled!==false?await declaredCrons(project.root,project.adapter).catch(error=>{throw refuse(`The declared scheduled triggers cannot run locally: ${error.message}`);}):[];
  const quietSeconds=quietLimit({options,crons,journey:declaresJourney(process.env)});
  lifetime={quietSeconds,scheduled:crons.length>0,terminal:Boolean(process.stdout.isTTY)};
  await registry.update({idleTimeout:quietSeconds});
  activity=activityClock({...clock,seconds:quietSeconds??Infinity,onIdle:()=>void stop('idle timeout'),onChange:recordActivity});
  if(devIdentity&&(options.verb==='preview'||demo))ownerEntry=nativeOwnerEntry({origin:selected.url,state:demo?.state??join(project.root,'.wrangler','state'),store,demo:!!demo,devKey});
  onStartupPhase('bind',`Opening the public listener on ${selected.host} port ${selected.port}.`);
  try {
   proxy=await runtimeFrontDoor({host:selected.host,port:selected.port,activity,door:selected.door,devKey:devKey??undefined,origin:selected.url,ownerEntry:(req,res)=>ownerEntry?.handle(req,res)});
  } catch(error) {
   if(options.verb!=='dev'||error instanceof RerError)throw error;
   throw new RerError('command_failed',store.redact(error.message),1,{cause:error});
  }
  const internal=proxy.runtimePort;
  if(selected.door)await announceDoorRoute(selected,proxy,registry);
  startup=undefined;
  const modelsLive = options.verb==='dev' ? await prepareLiveModels(project.root,options,store,controller.signal) : undefined;
  const adapterOptions={modelsLive,demo,selectedOrigin:selected.url,operationToken:operation.token,privateSettings:project.adapter.settings,runtimePort:internal,setRuntimePort:port=>proxy.setRuntimePort(port),helperPort:helperPorts(selected),devKey:devKey??undefined,devLogin:false,scheduled:crons.length>0,beforeStart:options.verb==='dev'?prerequisites:undefined,onStartupPhase:options.verb==='dev'?onStartupPhase:undefined};
  const input={[keys.email]:selected.vars[keys.email]};
  if(options.verb==='preview')await productionBuild(project,()=>store.run('Building fixed production output',process.execPath,[fileURLToPath(new URL('../bin/rer.mjs',import.meta.url)),'build','--cwd',project.root,'--json'],{cwd:project.root,phase:'build',signal:controller.signal,env:{...process.env,RER_LOCAL_OPERATION:operation.token},afterCommand:()=>recoverInterrupted(project.root,operation)}),text=>store.report(text));
  // A saved owner link also proves a successful dev start by an older CLI.
  const firstDevStart=mode==='dev'&&!await hasDevStartReceipt(project.root,devIdentity);
  const onLoadWaiting=firstDevStart?details=>{
   if(options.json)out.event('waiting',details);
   else out.progress(details.message+'\n');
  }:undefined;
  await serverResources(project.root,{signal:controller.signal,onLoadWaiting});
  controller.signal.throwIfAborted();
  let currentApp;
  await project.adapter.run(project.root,input,store,async child=>{
   currentApp=child;appExit=undefined;
   if(!startup)onStartupPhase('bind',`Starting the application on port ${internal}.`);
   child.once('exit',(code,signal)=>{
    if(child!==currentApp)return;
    appExit=new RerError('app_exited',`The application stopped unexpectedly (${signal?`signal ${signal}`:`exit ${code}`}).`,code||1);
    if(forwarding&&!reason){reason='unexpected application exit';controller.abort(appExit);finished({code:appExit.exitCode});}
   });
   const identity=child.pid&&await processInfo(child.pid);
   // The command store can report the exit and captured output if the
   // runtime failed before its process identity could be registered.
   if(!identity&&(!child.pid||child.exitCode!=null||child.signalCode!=null))return;
   if(!identity)throw Error('Runtime exited before custody registration.');
   await registry.update({runtimeProcess:{pid:identity.pid,start:identity.start}});
  },controller.signal,{...adapterOptions,verb:options.verb,dev:project.adapter.dev,preview:project.adapter.preview});
  // The runtime can receive public requests now. Keep announcement/registry
  // readiness false until the browser has verified that same public door.
  if(appExit)throw appExit;
  forwarding=true;
  // Dev loads modules on demand: render one document now, so the owner's first signed-in page after setup does not pay for the whole graph.
  if(options.verb==='dev'){
   onStartupPhase('ready probe',`Checking the first page render at ${new URL(WARMUP_PATH,selected.url)}.`);
   await warmDocumentRender(selected.url,proxy.probe,controller.signal,store);
  }
  // A key is sent (or printed) for a door origin only once the door proves it is ours.
  if(devKey)await verifyDoorFor(selected.url);
  if(demo)await demoGuarded(selected.url,demo.state,controller.signal);
  // Demo's dev-key exchange is authorized only after a native entry exists.
  // Verify that entry first, then leave a fresh single-use link for the owner.
  const ownerOpenUrl=await namingWait(sayWait,()=>checkedNativeEntry(project.root,()=>ownerEntry?.issue(),controller.signal,store));
  if(devIdentity&&options.verb==='dev')onStartupPhase('ready probe',`Checking the owner entry at ${new URL('/__dev/key',selected.url)}.`);
  const dev=devIdentity&&options.verb==='dev'&&await namingWait(sayWait,()=>devReady(project.root,selected.url,devKey,options,controller.signal,store));
  startup=undefined;
  if(options.verb==='dev'&&project.adapter.site){
   const {devSite}=await import('./site.mjs');
   try {
    site=await devSite(project,store,controller.signal,{host:selected.host,port:proxy.port});
    await registry.update({siteUrl:site.url});
   } catch(error) {
    if(error.code!=='site_private_data')throw error;
    const message=`Run site preview refused: ${error.message} The app is running; fix the site and run ${rerInvocation()} build --site before publishing it.`;
    if(options.json)out.event('warning',{code:error.code,message});else out.progress(`Warning: ${message}\n`);
   }
  }
  controller.signal.throwIfAborted();
  if(firstDevStart&&!(dev?.openUrl&&options.as===undefined)){
   // Persona starts and seeds without devIdentity do not save an owner link.
   const {writePrivateFile}=await shared('private-files.mjs');
   await writePrivateFile(join(await privateDirectory(project.root,['.rer','local']),'dev-started'),'ready\n');
  }
  if(!demo)endRun=await beginRun(project.root,{owner:registry.owner(),mode,scheduled:lifetime.scheduled});
  activity.ready();await emitReady(out,options,project,selected.url,dev,site?.url,demo,ownerOpenUrl,lifetime);
  if(crons.length){
   out.progress(`Running ${crons.length===1?'the scheduled trigger':'the scheduled triggers'} locally: ${crons.join(' | ')}\n`);
   void runScheduled({crons,url:`http://127.0.0.1:${proxy.runtimePort}`,path:options.verb==='preview'?'/cdn-cgi/local/scheduled':undefined,signal:scheduling.signal,report:run=>reportScheduled(out,options,run)});
  }
  const result=await stopped;
  if(termination)throw new RerError('cancelled',`Stopped by ${termination} after owned children were stopped.`,termination==='SIGINT'?130:143);
  if(infrastructureFailure)throw new RerError('server_bookkeeping_failed','Server bookkeeping failed; owned serving was stopped.',1);
  if(result?.code)throw appExit;
  return {};
 }catch(error){
  if(termination)throw new RerError('cancelled',`Stopped by ${termination} after owned children were stopped.`,termination==='SIGINT'?130:143);
  if(['idle timeout','explicit stop','demo ended'].includes(reason))return {};
  const failure=await lifecycleError(reason==='unexpected application exit'?appExit:error,store,project.root);
  if(startup){
   const prefix=`Dev startup failed during ${startup.phase}. ${startup.message}\n`;
   failure.message=prefix+failure.message;
   if(failure.humanMessage)failure.humanMessage=prefix+failure.humanMessage;
  }
  throw failure;
 }finally{
  await cleanup();
  // Before the stop is answered and the checkout is free: a next start writes its own record.
  await endRun?.(...endedBy(reason,termination,lifetime)).catch(error=>out.progress(`Could not record how this copy ended: ${error.message}\n`));
  cleaned();
  try{while(activityWriting)await activityWrites;await registry.close();}
  finally{for(const [name,handler]of handlers)process.off(name,handler);}
  if(unclosed.length)throw refuse(`Local shutdown could not be confirmed (${unclosed.join('; ')}). Preserve the local state before retrying.`);
  if(['explicit stop','idle timeout','demo ended'].includes(reason)&&!termination)out.progress(`Server stopped: ${reason}.\n`);
 }
}
// An end somebody asked for leaves no note. A system shutdown sends SIGTERM too, so that one does.
function endedBy(reason,termination,lifetime){
 if(termination)return termination==='SIGINT'?[]:['signal'];
 if(reason==='explicit stop')return [];
 return reason==='idle timeout'?['quiet',{quietSeconds:lifetime.quietSeconds}]:['failed'];
}
const localNotes=async(options,project,lifetime)=>[...(lifetime?[lifetimeNote(lifetime,options.verb)]:[]),await mailNote(project)];
function reportScheduled(out,options,run){
 const error=options.verb==='preview'&&run.status===404 ? 'The preview target does not expose /cdn-cgi/local/scheduled. Forward the adapter context scheduled flag to previewTarget, or set RER_RUNTIME_TRIGGERS=1 in a custom target using the shared production runtime. For another runtime, expose that internal trigger endpoint or declare scheduled:false.' : run.error;
 const at=new Date().toISOString().replace(/\.\d+Z$/,'Z'),outcome=run.skipped?`skipped (${error})`:run.ok?`ok ${run.ms}ms`:`failed (${run.status?`HTTP ${run.status}`:error}) ${run.ms}ms`;
 if(options.json)out.event('scheduled',{at,cron:run.cron,ok:run.ok,skipped:Boolean(run.skipped),status:run.status,ms:run.ms,...(error?{error}:{})});else out.human(`RER_SCHEDULED ${at} "${run.cron}" ${outcome}${error&&run.status?` — ${error}`:''}`);
}
async function hasDevStartReceipt(root,devIdentity){
 const paths=devIdentity?[devStartReceipt,ownerOpenReceipt]:[devStartReceipt];
 for(const path of paths){
  try{await contained(root,path,{privateFile:true});return true;}
  catch(error){if(error.code!=='missing_input')throw error;}
 }
 return false;
}
// dev also keeps its RER_OPEN link in owner-only .rer/local/open-url (0600),
// which reset removes with the rest of .rer/local, for a person or agent that
// did not keep the terminal output.
async function emitReady(out,options,project,url,dev,siteUrl,demo,ownerOpenUrl,lifetime){
 const {root}=project;
 if(options.verb==='dev'&&!demo&&options.as===undefined&&dev?.openUrl){
  const {privateDirectory,writePrivateFile}=await shared('private-files.mjs');
  await writePrivateFile(join(await privateDirectory(root,['.rer','local']),'open-url'),dev.openUrl+'\n');
 }
 await ready(out,url,dev||(ownerOpenUrl?{openUrl:ownerOpenUrl,native:true}:undefined),options.json,siteUrl,demo,options.verb === 'dev' && !options.demo ? root : undefined,ownerOpenUrl,demo?[]:await localNotes(options,project,lifetime));
}
// The owner-entry check answers once, at its end, and a busy computer may need
// its whole allowance of minutes. Name what it waits for after half a minute,
// and every minute after that.
export async function namingWait(say,check,{first=30000,every=60000}={}){
 const began=performance.now(),heard=new BroadcastChannel('rer-owner-entry');
 let waiting='the headless browser that opens it',timer;
 heard.onmessage=({data})=>{waiting=data;};
 const tell=()=>{say(`Still checking the owner entry after ${Math.round((performance.now()-began)/1000)} seconds. It waits for ${waiting}.`);timer=setTimeout(tell,every);};
 timer=setTimeout(tell,first);
 try{return await check();}finally{clearTimeout(timer);heard.close();}
}
export async function devReady(root,url,key,options,signal,store,startupLog){
 const as=options.as??'owner',persona=await resolvePersona(url,key,as,signal);
 // The owner persona names the owner the session will actually have (the
 // remaining owner once the setup owner has left), or none when none is left.
 // --as gives a link bound to that one person when the app's entry page can
 // redeem one; a seed whose dev layer predates those links takes the key link
 // with `as`, the only entry its page opens.
 const scoped=options.as!==undefined&&await entryRedeemsPersona(url,signal);
 const link=()=>scoped?personaOpenUrl(url,key,persona):openUrl(url,key,{path:'/__dev/key',as:persona.as});
 await ownerEntryReady(root,await link(),signal,store,{persona:scoped,startupLog});
 // A fresh persona link after the probe, so its 15 minutes start now.
 return {identity:true,signedInAs:persona.email??null,ownerLeft:as==='owner'&&!persona.email,openUrl:await link()};
}
async function checkedNativeEntry(root,issue,signal,store,startupLog){
 const link=await issue();
 if(!link)return;
 await ownerEntryReady(root,link,signal,store,{startupLog});
 // The probe redeemed its single-use grant. Announce a fresh grant through
 // that same checked public entry, leaving its redemption to the owner.
 return issue();
}
