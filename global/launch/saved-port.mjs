// A set-up checkout's saved port, settled by the installed launcher before any
// pin runs `rer dev`, so every pin (a pinned package hands the whole start to
// its own launcher) gets the same port rules and the same recovery line:
// `~/.local/bin/rer dev --port N` moves the checkout, keeping owner and data.
import { localPorts } from '../../onboarding/local-ports.mjs';
import { realpath } from 'node:fs/promises';
import { busyPortMessage } from '../../cli/port.mjs';
import { dispatcher } from '../checkout.mjs';
import { liveServers } from '../registry.mjs';
import { LaunchFailure } from './failure.mjs';
import { describeCheckout, devStarted, freePort, portTaken, setupNeeded } from './facts.mjs';
import { localDefaults } from './local-defaults.mjs';
import { launcherChosePort } from '../../cli/helper-port.mjs';
import { launchPath, savedPorts, setupState } from './state.mjs';
import { claimPort } from '../../cli/port-claim.mjs';
import { runVerb } from './steps.mjs';

const flagValue = (args, flag) => { const index = args.indexOf(flag); return index < 0 ? undefined : args[index + 1]; };

// The port of a saved direct loopback origin; a door or other origin has none.
export function loopbackPort(origin) {
 try { const url = new URL(origin); return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && url.port ? Number(url.port) : undefined; } catch { return undefined; }
}

// Pins before 0.2.147 refuse a busy saved port instead of moving the run.
function refusesBusySaved(version) {
 const [major, minor, patch] = String(version ?? '0.0.0').split(/[.-]/).map(Number);
 return [major, minor, patch].some(Number.isNaN) || major * 1e6 + minor * 1e3 + patch < 2147;
}

// A checkout that never announced its link, whose saved port another process
// took (during a long first setup, say), moves to a free port before it starts,
// as `rer setup --port` does: owner and data stay. One that has started keeps
// its port; so does an explicit --port, --door or --direct.
export async function moveFirstStart(port, { root, checkout, args, env, report, setup }) {
 if (env.RER_LOCAL_PORTS !== undefined || !port || flagValue(args, '--port') || args.includes('--door') || args.includes('--direct') || await devStarted(root) || !await portTaken(port)) return undefined;
 const held = [...(await liveServers(env)).map(record => record.port), ...await savedPorts(checkout, env)];
 const found = await freePort(held, next => claimPort(next, env), { ...env, RER_DEV_PORT_FROM: String(port + 1) });
 report({ phase: 'note', message: `port ${port} was taken by another process before this checkout first started; moving it to port ${found.port}, keeping its owner and data` });
 try { await setup(found.port); } catch (failure) { await found.release?.(); throw failure; }
 return found;
}

// `rer dev [--port N]` on a set-up checkout whose server is not running:
// --port N other than the saved port moves the checkout there first (the pin's
// own `setup --port N`); a port another process holds refuses with the line
// that recovers (a first start moves instead); a pin from 0.2.147 moves a busy
// saved port for the run itself, so it is left to it.
export async function settleSavedPort(root, args, { env = process.env, note }) {
 const checkout = await realpath(root), { entry } = dispatcher(root);
 if ((await liveServers(env)).some(record => record.checkout === checkout)) return;
 const described = await describeCheckout(root, entry, env);
 // A checkout still to set up (or to finish setting up) is the launch's to prepare.
 if (await setupNeeded(root, described, await setupState.read(launchPath(checkout, env)))) return;
 const saved = loopbackPort(described.local?.origin);
 if (!saved) return;
 const host = new URL(described.local.origin).hostname.replace(/^\[|\]$/g, ''), hostArgs = flagValue(args, '--host') ? ['--host', flagValue(args, '--host')] : [];
 const explicit = flagValue(args, '--port') === undefined ? undefined : Number(flagValue(args, '--port')), port = explicit ?? saved;
 const setup = (to, chosen = false) => runVerb(entry, ['setup', '--port', String(to), ...hostArgs], { root, env: { ...env, [localDefaults]: '1', ...(chosen ? { [launcherChosePort]: '1' } : {}) }, note, log: () => {}, children: new Set() });
 const assigned = localPorts(env);
 if (assigned && port !== assigned.public) throw new LaunchFailure(4, `The checkout uses port ${port}. Use --port ${assigned.public} to move it to its assigned block.`);
 if (await portTaken(port)) {
  if (explicit === undefined && await moveFirstStart(saved, { root, checkout, args, env, report: ({ message }) => note(message), setup: to => setup(to, true) })) return;
  if (explicit !== undefined || refusesBusySaved(described.cliVersion)) throw new LaunchFailure(4, await busyPortMessage({ port, host, root, saved: port === saved, env }));
  return;
 }
 if (explicit !== undefined && explicit !== saved) {
  note(`moving this checkout from port ${saved} to port ${explicit}, keeping its owner and data`);
  await setup(explicit);
 }
}
