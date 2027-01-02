import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { applyRerHome } from '../../cli/rer-home.mjs';
import { credentialDirectory } from '../../cli/business/credential-file.mjs';
import { installService, removeService, serviceStatus, stopService } from '../../cli/business/service.mjs';
import { joinServiceId } from '../../cli/business/join-state.mjs';
import { loadState, saveJson, stateDirectory, lockPairing } from '../../cli/business/state.mjs';
import { install, ownVersionName } from '../cli/install.mjs';
import { layout } from '../cli/layout.mjs';
import { ownManifest, ownRoot } from '../package-info.mjs';
import { compareVersions } from '../update/registry.mjs';
import { published, savedDesktop } from './desktop-recovery.mjs';
import { harnessPath, installedHarness, placeHarness, stageHarness, verifyPack } from './harness.mjs';
import { checkPython, checkSandbox, SandboxRefusal, signedInAgent } from './runtime.mjs';
import { starterConfig } from './verified-starter.mjs';

// The release includes the exact harness reviewed for ordinary desktop permissions.
const revision = '9f810176cfa3eab1e771ac18f15f4094050fb176';

const helperName = config => basename(dirname(dirname(config.rer)));
const versionOf = name => name.split('-').slice(0, -1).join('-');

// The helper runs from the rer and the harness it was started with. Connect
// brings both to this release, but never takes a newer one back.
async function needsUpdate(helper) {
 return helper !== await ownVersionName() && compareVersions(versionOf(helper), ownManifest().version) <= 0;
}

// The company's own files, the manager's memory and the skills it wrote are
// outside the harness folder. That folder holds rer's copy and nothing else:
// a changed one is refused here, never replaced.
async function prepare({ kind, folder, home, file, origin }) {
 const agent = await signedInAgent(kind);
 await checkPython(agent.env);
 const env = { ...agent.env, RER_HOME: home, XDG_BIN_HOME: join(home, 'bin') };
 applyRerHome(env, folder);
 const creds = credentialDirectory();
 if (creds) env.RER_BUSINESS_CREDENTIAL_DIR = creds;
 const paths = layout(env), exists = path => lstat(path).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
 let config = { desktop: true, folder, harness: harnessPath(folder), agent: { kind, bin: agent.bin }, node: process.execPath,
  origin, env: { ...env, PATH: paths.bin + ':' + env.PATH } }, inUse;
 if (await exists(file)) {
  inUse = helperName(await starterConfig(file));
  config = await savedDesktop(file, paths, config);
 } else if (await exists(join(stateDirectory(), 'service.json'))) throw Error('The desktop service is missing its saved starter settings.');
 await checkSandbox(config);
 const harness = await installedHarness(folder, new Set([revision, ...[...published.values()].map(([, pin]) => pin)]));
 await verifyPack(folder, harnessPath(folder));
 const staging = harness === revision ? undefined : await stageHarness(folder, revision);
 if (await install({ quiet: true, paths, inUse }) !== 0) throw Error('Could not install the company’s pinned rer.');
 const root = await realpath(paths.current);
 return { staging, config: { ...config, rer: join(root, 'global', 'rer.mjs') }, entrypoint: join(root, 'global', 'join', 'desktop-run.mjs') };
}

// What the owner reads last: which rer the helper runs now, and what this Connect changed.
function outcome(before, after, running) {
 const rer = versionOf(after);
 if (!before) return `The background helper runs rer ${rer}.`;
 if (before === after) return `The background helper runs rer ${rer}. This command had nothing newer to install.`;
 const from = versionOf(before);
 const updated = from === rer ? `to this build of rer ${rer}` : `from rer ${from} to ${rer}`;
 return `The background helper was updated ${updated}${running ? ' and started again. If your agent was in a session, a new one goes on with the same work' : ' and started'}.`;
}

/** Returns the one line that tells the owner which rer the helper runs. */
export async function installDesktop(state, self) {
 const kind = self.device?.agent_kind?.value;
 if (!['codex', 'claude'].includes(kind)) throw Error('The desktop helper needs the Claude Code or Codex agent that paired this computer.');
 const folder = state.workingFolder, home = join(folder, '.rer-home');
 if (stateDirectory() !== join(home, 'business')) throw Error('Desktop management needs this pairing in the company folder’s .rer-home/business. The existing pairing was kept.');
 if (JSON.parse(await readFile(join(ownRoot, 'package.json'), 'utf8')).name !== '@runeditrun/rer') throw Error('Use the packaged rer from the Business Connect command to install the desktop helper.');
 const unlock = await lockPairing();
 try {
  const paired = await loadState(), joinId = joinServiceId(state.origin, state.executorId);
  if (self.state !== 'active' || !self.desktop_management || self.optIns?.installService !== true ||
      paired?.revoked || paired?.desktopService !== joinId || state.desktopService !== joinId ||
      paired.origin !== state.origin || paired.businessId !== state.businessId || paired.executorId !== state.executorId || paired.workingFolder !== folder) {
   throw Error('The desktop pairing or approval changed. Check this computer in Business settings.');
  }
  const file = join(stateDirectory(), 'starter.json');
  const { installed, running } = await serviceStatus({ joinId });
  const saved = await starterConfig(file).then(helperName, error => { if (error.code === 'ENOENT') return; throw error; });
  if (running && saved) {
   if (!await needsUpdate(saved)) return outcome(saved, saved, running);
   if (process.env.RER_DESKTOP_AGENT === '1') return `The background helper still runs rer ${versionOf(saved)}: it was not updated, because this session runs inside it. Run the Connect command in a window of your own to update it.`;
  }
  let ready;
  // Until everything is fetched and checked, a running helper is left alone.
  try { ready = await prepare({ kind, folder, home, file, origin: state.origin }); }
  catch (error) {
   if (!running) throw error;
   if (error instanceof SandboxRefusal) throw Error(`The existing helper is still running unchanged. ${error.message}`);
   return `The background helper keeps running as it was${saved ? `, on rer ${versionOf(saved)}` : ''}; it was not updated. ${error.message}`;
  }
  // Every step from here can be the last one: the next Connect finishes the rest.
  if (installed) await removeService({ joinId, keepReceipt: true });
  else await stopService({ joinId });
  if (ready.staging) await placeHarness(folder, ready.staging);
  await saveJson('starter.json', ready.config);
  await installService({ consent: true, joinId, startStopped: true, entrypoint: ready.entrypoint, harnessRevision: revision });
  return outcome(saved, helperName(ready.config), running);
 } finally { await unlock(); }
}
