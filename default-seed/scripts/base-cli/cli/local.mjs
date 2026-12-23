import { rerInvocation, shared } from './shared.mjs';
import { lstat, readdir, rm } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { contained } from './project.mjs';
import { origin, loopback, listenHost } from './parse.mjs';
import { refuse } from './errors.mjs';
import { defaultPort, firstFreePort, claimFreePort, busyPortMessage } from './port.mjs';
import { localSettingKeys } from './settings.mjs';
import { doorSite } from './door.mjs';
import { selectDoor } from './door-mode.mjs';

export async function selectedOrigin(project, options, { setup = false } = {}) {
 const { readSettings } = await shared('adapter-settings.mjs');
 const vars = project.adapter?.hooks?.secrets ? (await readSettings(project.root, project.adapter.hooks.secrets)).values : {};
 const { origin: originKey } = localSettingKeys(project);
 let previous;
 if (vars[originKey]) {
  try { previous = new URL(vars[originKey]); } catch { throw refuse('Saved origin is malformed. Restore private settings or use confirmed reset.'); }
  if (previous.origin !== vars[originKey] || previous.protocol !== 'http:' || !loopback(previous.hostname.replace(/^\[|\]$/g, ''))) throw refuse('Saved origin is unsafe. Restore private settings or use confirmed reset.');
 }
 // A front-door origin (saved, or --door on a fresh setup) serves through the door.
 const door = await selectDoor(project, options, previous, { vars, savedOrigin: previous?.origin });
 if (door) return door;
 // A seed may declare the host a fresh checkout binds (commandAdapter({ host })),
 // such as localhost for a WebAuthn RP ID; a saved origin keeps its own host.
 const declared = project.adapter?.host;
 if (declared !== undefined && !listenHost(declared)) throw refuse('The seed adapter declares host ' + JSON.stringify(String(declared)).slice(0, 80) + '; it must be exactly 127.0.0.1, localhost or ::1.');
 const host = options.host ?? (previous && !doorSite(previous.origin) ? previous.hostname.replace(/^\[|\]$/g, '') : declared ?? '127.0.0.1');
 const savedPort = previous && !doorSite(previous.origin) ? Number(previous.port || 80) : undefined;
 // A first setup with no port asked for takes the first free one, never a busy one.
 // It holds its claim on that port until the setup ends (`release`).
 let port = options.port ?? savedPort, taken, release;
 // So does a set-up checkout whose saved port something else holds: a copy restored
 // beside its running original has the original's port. --port N is never changed.
 const busy = setup && options.port === undefined && savedPort !== undefined && await portInUse(host, savedPort);
 if ((port === undefined || busy) && setup) { ({ port, release } = await claimFreePort(host)); taken = !busy && port !== defaultPort; }
 port ??= defaultPort;
 const url = origin(host, port);
 // Setup on a saved checkout moves it to another port or loopback host; its
 // data stays. A front-door or other saved host cannot be moved this way.
 let moved;
 if (setup && previous && previous.origin !== url) {
  const savedHost = previous.hostname.replace(/^\[|\]$/g, '');
  if (savedHost !== host && !listenHost(savedHost)) throw refuse(`Setup origin conflicts with the saved installation. Reuse its origin or back up data and run ${rerInvocation()} reset --yes.`);
  moved = { from: previous.origin, to: url, fromPort: savedPort, hostMoved: savedHost !== host, busy };
 }
 return { url, host, port, vars, savedOrigin: previous?.origin, moved, explicitPort: options.port !== undefined, ...(taken ? { skipped: defaultPort } : {}), ...(release ? { release } : {}) };
}

async function portInUse(host, port) {
 const { inspectionContext } = await shared('process-diagnostics.mjs');
 const { probePort } = await shared('port-probe.mjs');
 const { available, code = 'EADDRINUSE' } = await probePort(host, port, { context: inspectionContext({ port, verb: 'setup' }) });
 return !available && code === 'EADDRINUSE';
}

// The port to serve on. A port either loopback holds is busy; with `move` (no
// --port given) a busy port moves this run to the next free one, else refuses.
export async function availablePort(host, port, { root, saved = false, verb = 'dev', move = false } = {}) {
 const { inspectionContext } = await shared('process-diagnostics.mjs');
 const { probePort } = await shared('port-probe.mjs');
 const context = inspectionContext({port,verb});
 const result = await probePort(host, port, { context });
 if (result.available) return port;
 if (result.code && result.code !== 'EADDRINUSE') throw refuse(`Port ${port} cannot be used on ${host}: ${result.code}. Check the address, or run ${rerInvocation()} dev --port PORT with a free port.`);
 if (move) return firstFreePort(host, port + 1);
 throw refuse(await busyPortMessage({ port, host, root, saved, context, listener: result.listener ?? null }));
}

export {setupInput} from './setup-input.mjs';

export async function stateSafety(project) {
 const { selectLocalState } = await shared('local/state.mjs');
 try { await selectLocalState(project.root, project.adapter.state); }
 catch { throw refuse('Local state placement is unsafe or ambiguous. Preserve legacy state and recover it explicitly before retrying.'); }
}

async function safeTree(project, path) {
 const absolute = await contained(project.root, path, { optional: true });
 let status; try { status = await lstat(absolute); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
 if (status.isSymbolicLink() || (!status.isFile() && !status.isDirectory()) || (process.getuid && status.uid !== process.getuid()) || (status.isFile() && status.nlink !== 1)) throw refuse('Reset inventory contains unsafe or linked storage. Preserve it and resolve placement.');
 if (status.isDirectory()) for (const entry of await readdir(absolute)) await safeTree(project, relative(project.root, resolve(absolute, entry)));
 return absolute;
}

export async function reset(project, options, out) {
 await stateSafety(project);
 const { localOperation } = await shared('local/operation.mjs');
 let operation;
 try { operation = await localOperation(project.root, undefined, { action: 'reset', progress: text => out.localOperationWait(text) }); }
 catch (error) { throw refuse(error.message); }
 try { return await resetHeld(project,options,out,operation); }
 finally { await operation.release(); }
}

async function resetHeld(project,options,out,operation) {
 await refuseLegacyProcess(project,{reset:true,verb:'reset',operation});
 const { strandedOriginals } = await shared('local/recovery.mjs');
 if ((await strandedOriginals(project.root)).length) throw refuse(`An interrupted build holds private settings. Run ${rerInvocation()} build to recover them before reviewing reset.`);
 // The seed's own safety check (legacy data it still has to recover, for
 // example) runs before the inventory and confirmation; --yes cannot skip it.
 const preflight = project.adapter.resetPreflight;
 if (preflight !== undefined) {
  if (typeof preflight !== 'function') throw refuse('The seed adapter declares a reset preflight that is not a function.');
  try { await preflight({ root: project.root }); } catch (error) { throw refuse(`Reset refused by the seed's preflight: ${error?.message || 'no reason given'}`); }
 }
 const declared = project.adapter.settings ?? [];
 for (const path of declared) if (!/^\.dev\.vars(?:\.previous)?$|^data\/[a-zA-Z0-9_-]+\.json$/.test(path)) throw refuse('Generated settings inventory is unsafe; declare specific private settings files.');
 const paths = [...new Set(['.wrangler/state', '.rer/local', '.seed/installer', ...declared])];
 const inventory = [];
 for (const path of paths) if (await safeTree(project, path)) inventory.push(path);
 const warning = await keysWarning(project, inventory);
 if (options.json) out.event('inventory', { paths: inventory, ...(warning ? { warning } : {}) }); else out.human([`reset inventory: ${inventory.length ? inventory.join(', ') : '(empty)'}`, ...(warning ? [warning] : [])].join('\n'));
 if (!options.yes) throw refuse('Reset requires explicit confirmation. Review the inventory, then pass --yes.');
 // The shared lock lives outside every removal path and remains held throughout.
 for (const path of inventory) { const absolute = await safeTree(project, path); if (absolute) await rm(absolute, { recursive: true, force: true }); }
 return { paths: inventory };
}

// Reset takes the settings file with the data. Name the secrets in it, because a
// backup loaded later opens its sealed values only with this installation key.
async function keysWarning(project, inventory) {
 const settings = project.adapter.hooks?.secrets ?? {}, file = settings.file ?? '.dev.vars';
 if (!inventory.includes(file)) return;
 const { readSettings } = await shared('adapter-settings.mjs'), { secretValues } = await shared('local/environment.mjs');
 let values;
 try { ({ values } = await readSettings(project.root, settings)); } catch { return `Reset deletes ${file} and every key in it. Copy it first if you may need them.`; }
 const names = Object.keys(values).filter(name => secretValues({ [name]: values[name] }).length);
 if (!names.length) return;
 return `Reset deletes ${file} and with it ${names.join(', ')}.${names.includes('INSTALLATION_KEY') ? ' A backup of this tool opens its sealed values only with this INSTALLATION_KEY.' : ''} To keep them: cp ${file} FILE, somewhere outside this checkout, before you reset.`;
}

export async function refuseLegacyProcess(project,{reset=false,verb='dev',operation,isolated=false}={}) {
 // Every caller must keep this exclusive checkout proof through its operation.
 const {localOperation}=await shared('local/operation.mjs');
 if(!operation?.token)throw refuse('Local ownership inspection requires the checkout operation lock.');
 await localOperation(project.root,operation.token);
 let selected;try{selected=await selectedOrigin(project,{});}catch(error){if(!reset)throw error;}
 // Confirmed reset can recover malformed settings; checkout/state custody is
 // still checked even when there is no usable saved origin.
 const {localProcessConflict,inspectionContext,uncheckedInspection}=await shared('process-diagnostics.mjs');
 // The front door holds a door origin's port, not this checkout.
 let conflict;
 try{conflict=await localProcessConflict(project.root,selected?.door?undefined:selected?.savedOrigin,inspectionContext({verb,budgetMs:3000}));}
 catch(error){
  if(!uncheckedInspection(error))throw error;
  // Demo serves isolated data. Even a read-only SQLite connection can update
  // canonical WAL read marks, so its owner-state byte preservation forbids it.
  if(!isolated){
   const {sqliteCustody}=await shared('local/sqlite-custody.mjs');
   const database=await sqliteCustody(project.root);
   if(database)throw refuse(`Another process holds an active SQLite lock on ${database}. Process inspection did not identify its PID. Stop unmanaged local servers (including Wrangler), then retry. Use ${rerInvocation()} dev --stop or ${rerInvocation()} preview --stop for a registered server.`);
  }
  return {lockProof:true};
 }
 if(conflict) {
  const retry = verb === 'dev' && selected?.port ? `${rerInvocation()} dev --port ${selected.port}` : `${rerInvocation()} ${verb}`;
  throw refuse(`A local process holds ${conflict.reason}: PID ${conflict.pid} (${conflict.command}). Stop it with: kill ${conflict.pid}, then run: ${retry}`);
 }
}
