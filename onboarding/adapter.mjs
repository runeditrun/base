import { localPorts } from './local-ports.mjs';
import { rerInvocation } from './rer-invocation.mjs';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { commandFailure, approvedFailure, installationFailure, installationFailureMessage, isBusyFailure } from './failures.mjs';
import { withoutLocalVariables } from './local/build.mjs';
import { buildEnvironment } from './local/environment.mjs';
import { localOperation } from './local/operation.mjs';
import { recoverInterrupted } from './local/recovery.mjs';
import { credentialValues } from './redaction.mjs';
import { dependencyEnvironment } from './dependency-environment.mjs';
import { labels } from './adapter-labels.mjs';
import { chooseOrigin, prepareSettings, readSettings } from './adapter-settings.mjs';
import {listenerPorts,listenerOwnership,processName,inspectionContext} from './process-diagnostics.mjs';
import { appFetch } from './app-fetch.mjs';
import { owner, signIn } from './adapter-auth.mjs';
import { installerDevKey } from './dev-identity.mjs';
import { assertArchiveFree } from './archive-output.mjs';
import { startOriginDiagnostic } from './start-origin-diagnostic.mjs';
export { ownerAccountHosting } from './adapter-hosting.mjs';

// The adapter kit for an existing seed. A seed's scripts/installer/local.mjs
// declares its hooks; the kit runs them in one order through the captured
// command store, with canned failures and owned-process cleanup:
//
//   requirements → prepare → dependencies → secrets → build → migrate →
//   start (spawn, onApp, waitForReady) → owner → signIn → hosting → complete
//
// A hook is a command (`[command, args, options?]`), a function returning one
// (or an array of them), or a function doing its own work through the context.
// `false` or an absent hook skips that phase. See README "Adopting in an
// existing seed".

export { labels } from './adapter-labels.mjs';
const hookNames = ['node', 'tools', 'prepare', 'prepareData', 'dependencies', 'origin', 'secrets', 'build', 'migrate', 'start', 'health', 'owner', 'signIn', 'hosting', 'guard', 'failure', 'features', 'localOwner', 'sessionSecretKey'];

// Feature flags shown by the shared browser flow must describe what this
// adapter really does. localTrialWithoutEmail claims that sign-in works with no
// mail provider; hosting needs a hosting hook.
export function adapterFeatures(hooks, features = {}) {
 const result = { hosting: false, github: false, artwork: false, ...features };
 if (result.localTrialWithoutEmail === true && !hooks.signIn) throw new TypeError('localTrialWithoutEmail needs a signIn hook.');
 if (result.hosting === true && !hooks.hosting) throw new TypeError('features.hosting needs a hosting hook.');
 if (hooks.hosting && result.hosting !== true) throw new TypeError('A hosting hook must be declared with features.hosting.');
 return Object.freeze(result);
}

export function localInstaller(hooks = {}) {
 for (const key of Object.keys(hooks)) if (!hookNames.includes(key)) throw new TypeError(`Unknown installer hook: ${key}`);
 for (const tool of hooks.tools ?? []) if (!['node', 'npm', 'pnpm', 'git'].includes(tool)) throw new TypeError(`Unsupported required tool: ${tool}. Use node, npm, pnpm or git.`);
 const features = adapterFeatures(hooks, hooks.features);
 if (hooks.sessionSecretKey !== undefined && !/^[A-Z][A-Z0-9_]*$/.test(hooks.sessionSecretKey)) throw new TypeError('sessionSecretKey must name a setting, such as AUTH_SECRET.');
 async function run(root, input, store, onApp, signal, options = {}) {
  const context = Object.assign(createContext(root, input, store, onApp, signal, hooks.guard), options);
  context.manifest=store.setupManifest;
  context.sessionSecretKey=hooks.sessionSecretKey??'SESSION_SECRET';
  store.addSecrets?.(credentialValues(process.env,context.manifest?.fields.filter(field=>field.kind==='secret').map(field=>field.name)));
  context.ownerClaim=context.manifest?.steps.find(step=>step.type==='owner-claim');
  options.onContext?.(context);
  const verb = options.verb ?? 'installer';
  await store.configureQueue?.({verb});
  await requirements(context, hooks);
  if (['installer', 'setup'].includes(verb) && hooks.prepare) await hooks.prepare(context);
  if (verb === 'installer' && hooks.dependencies !== false) await phase(context, hooks, 'dependencies', hooks.dependencies ?? ['pnpm', ['install', '--frozen-lockfile']]);
  if (['installer', 'setup'].includes(verb) && hooks.secrets) await prepareSettings(context, hooks);
  else { context.origin = await chooseOrigin(context, hooks); if (hooks.secrets) context.vars = (await readSettings(root, hooks.secrets)).values; }
  // Overrides are runtime bindings only; never republish the saved settings.
  if (['dev','preview'].includes(verb) && hooks.secrets?.originKey) context.vars[hooks.secrets.originKey] = context.origin;
  store.addSecrets?.(Object.entries(context.vars).filter(([key]) => /secret|token|password/i.test(key)).map(([, value]) => value));
  if (['installer', 'setup', 'build'].includes(verb) && hooks.build) {
   await build(context, hooks);
   context.onStartupPhase?.('setup', 'Continuing local setup.');
  }
  // Every dev start applies pending local migrations before starting the app.
  // A demo uses only options.demo.state, then claims the owner there.
  const demo = verb === 'dev' && Boolean(options.demo);
  if (['installer', 'setup', 'dev'].includes(verb) && hooks.migrate) {
   try { await phase(context, hooks, 'migrate', hooks.migrate); }
   catch (error) {
    if (verb !== 'dev' || signal?.aborted || isBusyFailure(error)) throw error;
    const failure = approvedFailure(error);
    throw Object.assign(commandFailure(`${store.redact(failure?.message ?? error.message)}\nLocal migrations failed. Fix the error and run ${rerInvocation()} setup before trying again.`, failure ?? {}), {cause:error});
   }
  }
  await options.beforeStart?.(context);
  if (['installer', 'setup', 'dev', 'preview'].includes(verb) && hooks.start) await start(context, verb === 'preview' ? {...hooks,start:options.preview} : verb === 'dev' && options.dev ? { ...hooks, start: options.dev } : hooks);
  if ((['installer', 'setup'].includes(verb) || demo) && hooks.owner) {
   if (typeof hooks.owner === 'function' || Array.isArray(hooks.owner)) await phase(context, hooks, 'owner', hooks.owner);
   else await owner(context, hooks.owner);
  }
  if (['installer', 'setup', 'dev', 'preview'].includes(verb) && hooks.signIn) await signIn(context, hooks.signIn);
  if (verb === 'installer' && hooks.hosting) await hosting(context, hooks.hosting);
  store.state.appUrl = context.appUrl ?? (context.app ? context.origin : context.hostedUrl ?? context.origin);
  if (context.hostedUrl) store.state.hostedUrl = context.hostedUrl;
  await store.step(verb === 'build' ? labels.built : labels.complete);
  await store.phase('complete');
  return context;
 }
 async function install(root, input, store, onApp, signal) {
  let app, context, release;
  try {
   let operation;
   if (store.ownCleanup) {
    operation = await localOperation(root, undefined, { action: 'setup', signal, progress: text => store.report?.(text.trimEnd()) });
    let released = false;
    release = async () => { if (!released) { released = true; await operation.release(); } };
    store.ownCleanup(signal, release);
    await recoverInterrupted(root, operation);
   }
   // The installer page offers the checkout's one-click dev entry after setup.
   const devKey = await installerDevKey(root);
   if (devKey) store.addSecrets?.([devKey]);
   await run(root, input, store, child => { app = child; onApp(child); }, signal, { operationToken:operation?.token,devKey:devKey??undefined,onContext(value) { context = value; } });
   if (devKey && store.state.phase === 'complete' && !store.state.hostedUrl) store.state.devOpen = true;
   if(!app)await release?.();
  } catch (error) {
   // Keep the attempt active until its owned processes and captured pipes
   // close. Publishing failure earlier would allow a retry beside the old app.
   if (app) await store.stop(app);
   await store.stopCommands?.(signal);
   store.state.error = hooks.failure?.(error, context ?? { root, input, store, app }) ?? installationFailureMessage(error);
   await store.phase('failed');
  }
 }
 // export and import read files the seed generates (its Worker config, for one); `prepareData` regenerates them, so a copy that never ran setup or build still completes.
 async function prepareData(root, store, signal) { if (hooks.prepareData) await phase(createContext(root, {}, store, () => {}, signal, hooks.guard), hooks, 'prepareData', hooks.prepareData); }
 return { install, prepareData, features, settings:hooks.secrets, supplied:hooks.secrets?.supplied??[], ownerBootstrap:Boolean(hooks.owner&&typeof hooks.owner==='object'&&!Array.isArray(hooks.owner)), run, hooks: { dependencies: ['pnpm', ['install', '--frozen-lockfile']], health: defaultHealth, ...hooks } };
}

function createContext(root, input, store, onApp, signal, guard) {
 const context = {
  root, input, store, onApp, signal, vars: {},
  // One captured command. An unsuccessful command becomes the canned failure
  // for `step`, keeping the captured exit, output and log path.
  async run(label, command, args = [], { step = 'setup', ...options } = {}) {
   if (guard) await guard(context);
   try { return await store.run(label, command, args, { cwd: root, signal, ...options }); } catch (error) {
    if (signal?.aborted || options.signal?.aborted || isBusyFailure(error)) throw error;
    throw Object.assign(installationFailure('command_failed', { step, diagnostic: error }), {cause:error});
   }
  },
  fail(step) { return installationFailure('command_failed', { step }); },
 };
 return context;
}

async function requirements(context, hooks) {
 if (hooks.node && !atLeast(process.versions.node, hooks.node)) throw installationFailure('node_version', { version: hooks.node });
 for (const tool of hooks.tools ?? ['pnpm']) if (!await onPath(tool)) throw installationFailure('missing_tool', { tool });
}

function atLeast(actual, required) {
 const [a, b] = [actual, required].map(value => value.split('.').map(Number));
 for (let index = 0; index < 3; index++) if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) > (b[index] ?? 0);
 return true;
}

async function onPath(tool) {
 const names = process.platform === 'win32' ? ['.exe', '.cmd', ''].map(suffix => tool + suffix) : [tool];
 for (const directory of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
  for (const name of names) {
   try { await access(join(directory, name), constants.X_OK); return true; } catch {}
  }
 }
 return false;
}

const steps = { prepareData: 'setup', dependencies: 'dependencies', build: 'build', migrate: 'setup', start: 'start', owner: 'setup', signIn: 'setup', hosting: 'deploy' };

async function commandsFor(context, hook) {
 const value = typeof hook === 'function' ? await hook(context) : hook;
 if (value === undefined || value === false) return [];
 if (!Array.isArray(value)) throw new TypeError('An installer command hook returns [command, args, options].');
 return typeof value[0] === 'string' ? [value] : value;
}

async function phase(context, hooks, name, hook) {
 await context.store.step(labels[name]);
 for (const [command, args = [], options = {}] of await commandsFor(context, hook)) {
  // Dependency installs run third-party build scripts without credentials.
  await context.run(labels[name], command, args, { step: steps[name], ...options, ...(name === 'dependencies' ? { env: dependencyEnvironment(options.env ?? process.env) } : {}) });
 }
}

// The build runs with all declared private files moved aside so a bundler cannot copy local
// credentials into its output. A seed build that wraps itself in the same
// local runner inherits this operation through RER_LOCAL_OPERATION.
async function build(context, hooks) {
 const { root, store } = context;
 context.onStartupPhase?.('build', 'Building the application.');
 await store.step(labels.build);
 let restoreFailure;
 await withoutLocalVariables(root, async ({ operation, restore }) => {
  const commands=await commandsFor(context,hooks.build);
  for (const [index,[command, args = [], options = {}]] of commands.entries()) {
   await context.run(labels.build, command, args, { step: 'build', ...options, afterCommand: result => (result?.code!==0 || index===commands.length-1) ? restore() : undefined, env: { ...buildEnvironment(context.manifest?.fields.map(field=>field.name),options.env??process.env), RER_LOCAL_OPERATION: operation.token } });
  }
 }, { settings: [...(context.privateSettings ?? ['.dev.vars', '.dev.vars.previous']), hooks.secrets?.file ?? '.dev.vars'], nested: context.operationToken ?? null,
  signal: context.signal, progress: text => store.report?.(text.trimEnd()), report: message => { restoreFailure = message; store.report?.(message); } });
 if (restoreFailure) throw installationFailure('command_failed', { step: 'build' });
 await assertArchiveFree(join(root, 'dist'));
}

// Health is the application's own /health: HTTP 200 with JSON status "ok"
// unless the seed supplies another check. Each probe honours its signal.
export async function defaultHealth(url, signal) {
 const response = await appFetch(url, { signal });
 if (!response.ok) {
  await response.body?.cancel();
  return { ready: false, status: response.status, message: `HTTP ${response.status}` };
 }
 let status;
 try { status = (await response.json())?.status; } catch {
  return { ready: false, status: response.status, message: `HTTP ${response.status}; invalid health JSON` };
 }
 return { ready: status === 'ok', status: response.status, message: `HTTP ${response.status}; health status ${status === 'ok' ? 'ok' : 'not ok'}` };
}

const hasLocalState = root => access(join(root, '.wrangler/state')).then(() => true, () => false);
// Under heavy load or right after restoring local D1 state, workerd can drop
// Miniflare's loopback control socket during @cloudflare/vite-plugin's
// configureServer before Vite ever binds or handles a request.
function transientRuntimeStartupDrop(prior) {
 const text = [prior?.message, ...(prior?.step?.output ?? [])].filter(Boolean).join('\n');
 return /(?:UND_ERR_SOCKET|SocketError:\s*other side closed|ERR_RUNTIME_FAILURE|\b(?:ECONNRESET|EPIPE)\b)/.test(text)
  && /(?:Vite startup failed|fetch failed|Workers runtime failed)/i.test(text);
}

async function start(context, hooks) {
 const { store, onApp, signal } = context;
 const urlPort=Number(new URL(context.origin).port||80);
 let expectedPort=context.runtimePort??urlPort;
 const reportBind=port=>context.onStartupPhase?.('bind',port===0?'Waiting for the application listener to bind to an OS-assigned port (port 0).':`Starting the application listener on port ${port}.`);
 reportBind(expectedPort);
 await store.step(labels.start);
 const [[command, args = [], options = {}]] = await commandsFor(context, hooks.start);
 const { health = '/health', ready, timeoutMs, softAfterMs, intervalMs, runtimePortHandshake, ...spawnOptions } = options;
 const url = new URL(health, context.origin), probeUrl = store.redact(url.origin + url.pathname);
 const reportProbe=()=>context.onStartupPhase?.('ready probe',`Checking GET ${probeUrl}.`);
 const assigned = localPorts();
 const handshakePort = runtimePortHandshake ? assigned?.runtime ?? 0 : expectedPort;
 if(runtimePortHandshake)reportBind(handshakePort);
 if (hooks.guard) await hooks.guard(context);
 // Only explicit application bindings are candidates for a port mismatch. A
 // descendant's open socket alone says nothing about its protocol or purpose.
 const declaredPorts=new Set([spawnOptions.env?.RER_RUNTIME_PORT,...args.flatMap((arg,index)=>arg==='--port'?[args[index+1]]:arg.startsWith('--port=')?[arg.slice(7)]:[])].filter(value=>/^\d+$/.test(String(value))).map(Number).filter(port=>port>0&&port<=65535));
 const readinessLabel=runtimePortHandshake?`${labels.start} (waiting for the bound internal listener or GET ${probeUrl})`:`${labels.start} (expected internal port ${expectedPort}; GET ${probeUrl})`;
 // A seed can use the managed IPC handshake without developmentTarget's
 // options (Uptime does). Give that real listener/health journey the same
 // first-run budget, including Vite dependency optimization.
 const readinessTimeoutMs=timeoutMs??(runtimePortHandshake?900000:60000),readinessStarted=performance.now();
 if(runtimePortHandshake)store.report('Waiting for the application server to finish starting; first launch may optimize dependencies.');
 const maxAttempts=runtimePortHandshake?3:1;
 let child,announcement,detectedMismatch,lastStatus;
 // Keep context after the number: conservative redaction treats a trailing
 // credential prefix as private even when it happens to be an ordinary port.
 const mismatch=port=>({fatal:detectedMismatch=`the application listened on port ${port} but the CLI expected ${expectedPort} for the runtime listener`});
 const ownedPorts=async()=>{
  try{return await listenerPorts(child.pid);}
  catch(error){throw Object.assign(installationFailure('command_failed',{step:'start',diagnostic:error}),{cause:error});}
 };
 for(let attempt=0;attempt<maxAttempts;attempt++){
  announcement=undefined;detectedMismatch=undefined;lastStatus=undefined;
  let connected = false;
  try { child = store.spawn(labels.start, command, args, { cwd: context.root, signal, ...spawnOptions }); } catch (error) {
   if (signal?.aborted) throw error;
   throw Object.assign(installationFailure('command_failed', { step: 'start', diagnostic: error }), {cause:error});
  }
  const announced=message=>{
   if(message?.type==='rer-listening')announcement=message;
   if(message?.type==='rer-startup-phase'&&message.phase==='build')context.onStartupPhase?.('build','Preparing the Vite configuration and application modules.');
   if(message?.type==='rer-startup-phase'&&message.phase==='bind')reportBind(handshakePort);
  };
  child.on('message',announced);
  context.app = child;
  await onApp(child);
  const remainingMs=Math.max(1000,readinessTimeoutMs-Math.round(performance.now()-readinessStarted));
  try {
   await store.waitForReady(readinessLabel, child, async probeSignal => {
    if(runtimePortHandshake){
     if(!announcement)return {ready:false,message:'Waiting for the application listener handshake'};
     const {port,requestedPort}=announcement;
     if(!Number.isInteger(port)||port<1||port>65535)return {fatal:'The application reported an invalid listener port.'};
     if(requestedPort!==handshakePort || handshakePort!==0 && (port!==expectedPort || port!==handshakePort))return mismatch(port);
     if(!assigned && context.runtimePort!==port){
      const ownership=await listenerOwnership(child.pid,port,'127.0.0.1',inspectionContext({port,signal:probeSignal,budgetMs:3000}));
      if(ownership.status!=='owned')return {fatal:'The application listener handshake did not identify an owned socket.'};
      context.setRuntimePort(port);context.runtimePort=port;expectedPort=port;
     }
    }
    // A predictable internal port could already be occupied. Open the public
    // proxy only after the managed group owns the exact loopback listener.
    if (assigned && !connected && context.setRuntimePort) {
     const owner = await listenerOwnership(child.pid, expectedPort, '127.0.0.1', inspectionContext({port:expectedPort,signal:probeSignal,budgetMs:3000}));
     if (owner.status === 'other') return {fatal:'Another process owns the assigned runtime listener.'};
     if (owner.status !== 'owned') return {ready:false,message:'Waiting for the assigned runtime listener.'};
     connected = true;
     context.setRuntimePort(expectedPort);
     child.once('exit', () => context.setRuntimePort(undefined));
    }
    reportProbe();
    let result;
    try { result=await (ready??hooks.health??defaultHealth)(url.href,probeSignal,context); }
    catch(error){
     if(probeSignal.aborted)throw error;
     const code=error.cause?.code??error.code;
     result={ready:false,message:`Health request failed${/^(?:E[A-Z0-9_]+|UND_ERR_[A-Z0-9_]+)$/.test(code??'')?` (${code})`:''}`};
    }
    if(!probeSignal.aborted&&Number.isInteger(result?.status)&&result.status>=100&&result.status<=599)lastStatus=result.status;
    if(result===true||result?.ready===true)return result;
    // Diagnose an explicit misbinding through socket custody, never HTTP. In
    // particular, workerd's auxiliary RPC sockets must not receive /health while
    // Vite is still starting. A runtime announcement can identify its application
    // socket even when workerd itself serves it (the production target).
    const candidates=[...declaredPorts].filter(port=>port!==expectedPort);
    if(candidates.length){
     const inspection=inspectionContext({signal:probeSignal,budgetMs:3000});
     const ports=await listenerPorts(child.pid,inspection);
     if(!ports.includes(expectedPort))for(const port of candidates.filter(port=>ports.includes(port))){
      const ownership=await listenerOwnership(child.pid,port,'127.0.0.1',inspection);
      if(ownership.status!=='owned')continue;
      const name=await processName(ownership.pid,inspection);
      if(/^workerd(?:[.-]|$)/i.test(name)&&!(announcement?.port===port&&announcement.requestedPort===port))continue;
      return mismatch(port);
     }
    }
    return result;
   }, { signal, timeoutMs: remainingMs, ...(softAfterMs ? { softAfterMs } : {}), ...(intervalMs ? { intervalMs } : {}) });
   break;
  } catch (error) {
   if (signal?.aborted) throw error;
   if(detectedMismatch){reportBind(expectedPort);throw Object.assign(installationFailure('command_failed',{step:'start',diagnostic:error}),{cause:error});}
   if(runtimePortHandshake&&!announcement){
    const prior=approvedFailure(error);
    if(attempt+1<maxAttempts&&transientRuntimeStartupDrop(prior)){
     await store.stop(child,{keepCleanups:true});
     context.app=undefined;
     store.report('The local Workers runtime closed its startup connection before listening; retrying startup with existing local state kept.');
     await new Promise(resolve=>setTimeout(resolve,250));
     if(signal?.aborted)throw error;
     continue;
    }
    const kept=await hasLocalState(context.root)?' Existing local state in .wrangler/state was kept.':'';
    const message=`No managed listener was announced after ${Math.round(performance.now()-readinessStarted)} ms (allowed ${readinessTimeoutMs} ms).${kept} Check the runtime startup output in the log below, correct the startup error, then run ${rerInvocation()} ${context.verb??'setup'} again.`;
    throw Object.assign(installationFailure('command_failed',{step:'start',diagnostic:commandFailure(`${message}\n${prior?.message??readinessLabel}`,prior??{})}),{cause:error});
   }
   const ports=await ownedPorts().catch(inspectionError=>{
    if(signal?.aborted||!context.onStartupPhase)throw inspectionError;
    return [];
   });
   if(context.onStartupPhase||ports.length){
    let diagnosis;
    try { diagnosis=await startOriginDiagnostic(context,hooks,child,health,ready); }
    catch (diagnosticError) { if(signal?.aborted)throw diagnosticError; }
    const bound=runtimePortHandshake||ports.includes(expectedPort)||lastStatus!==undefined&&lastStatus!==503;
    if(!bound)reportBind(expectedPort);
    const listener=ports.length?`Application listened on port ${ports.join(', ')}.`:bound?'':`No owned listener was found on port ${expectedPort}.`;
    const status=lastStatus===undefined?'no HTTP response':`HTTP ${lastStatus}`;
    const message=store.redact(diagnosis??`${listener?listener+' ':''}Readiness failed for GET ${probeUrl} through expected internal port ${expectedPort}. Last status: ${status}.`);
    store.report(message);const prior=approvedFailure(error);error=Object.assign(commandFailure(`${prior?.message??readinessLabel}\n${message}`,prior??{}),{cause:error});
   }
   throw Object.assign(installationFailure('command_failed', { step: 'start', diagnostic: error }), {cause:error});
  } finally { child.removeListener('message',announced); }
 }
 // Another app can take the loopback port between the port check and the bind;
 // its /health would pass. Claim and sign in only against the process this
 // setup started.
 let ownership;
 try { ownership=await listenerOwnership(child.pid,expectedPort,context.runtimePort?'127.0.0.1':url.hostname,inspectionContext({port:expectedPort,verb:context.verb??'setup',signal})); }
 catch(error){
  if (signal?.aborted) throw error;
  throw Object.assign(installationFailure('command_failed',{step:'start',diagnostic:error}),{cause:error});
 }
 if (ownership.status !== 'owned') {
  reportBind(expectedPort);
  const message = (store.redact??(value=>value))(ownership.status==='other'
   ? `Another process answered on port ${expectedPort}; the application did not bind it. Listener PID ${ownership.pid}. Nothing was sent. Stop that process or choose another port, then run setup again.`
   : `Could not confirm the application on port ${expectedPort}: repeated inspection found no listener on the health address. Nothing was sent. Check the application binding, then run ${rerInvocation()} ${context.verb??'setup'} again.`);
  store.report?.(message);
  throw installationFailure('command_failed', { step: 'start', diagnostic: commandFailure(message, {}) });
 }
}

async function hosting(context, hook) {
 await context.store.step(labels.hosting);
 for (const [command, args = [], options = {}] of await commandsFor(context, hook)) await context.run(labels.hosting, command, args, { step: 'deploy', ...options });
}


export { freePort, readSettings } from './adapter-settings.mjs';
