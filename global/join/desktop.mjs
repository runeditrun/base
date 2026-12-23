import { lstat, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { applyRerHome } from '../../cli/rer-home.mjs';
import { credentialDirectory } from '../../cli/business/credential-file.mjs';
import { installService, removeService, serviceStatus } from '../../cli/business/service.mjs';
import { joinServiceId } from '../../cli/business/join-state.mjs';
import { loadState, saveJson, stateDirectory, lockPairing } from '../../cli/business/state.mjs';
import { install } from '../cli/install.mjs';
import { layout } from '../cli/layout.mjs';
import { ownRoot } from '../package-info.mjs';
import { savedDesktop } from './desktop-recovery.mjs';
import { harnessPath, installHarness } from './harness.mjs';
import { checkPython, loginNames, signedInAgent } from './runtime.mjs';
import { starterConfig } from './verified-starter.mjs';

// The release includes the exact harness reviewed for ordinary desktop permissions.
const revision = '24b56aa5924d8f35f5feeaa17c852f2b9b4efd99';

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
  if ((await serviceStatus({ joinId })).running) {
   // An earlier rer saved no login name. Its running helper takes this at its next start.
   const config = await starterConfig(file);
   if (!config.env.USER) await saveJson('starter.json', { ...config, env: { ...loginNames(), ...config.env } });
   return;
  }
  const agent = await signedInAgent(kind);
  await checkPython(agent.env);
  const env = { ...agent.env, RER_HOME: home, XDG_BIN_HOME: join(home, 'bin') };
  applyRerHome(env, folder);
  const creds = credentialDirectory();
  if (creds) env.RER_BUSINESS_CREDENTIAL_DIR = creds;
  const paths = layout(env);
  const settings = { desktop: true, folder, harness: harnessPath(folder), agent: { kind, bin: agent.bin }, node: process.execPath,
   origin: state.origin, env: { ...env, PATH: paths.bin + ':' + env.PATH } };
  const service = { consent: true, joinId, startStopped: true };
  const exists = path => lstat(path).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
  const receipt = await exists(join(stateDirectory(), 'service.json'));
  if (await exists(file)) {
   const { config, installed, harnessRevision, otherNode } = await savedDesktop(file, paths, settings, revision);
   // The service file names its node. Replace the file rer wrote; an edited one is refused.
   if (receipt && otherNode) await removeService({ joinId });
   await saveJson('starter.json', config);
   // A first install can stop after saving settings, before writing the receipt.
   const restore = !otherNode && (receipt || paired.applied?.installService !== undefined);
   await installService({ ...service, restore, entrypoint: join(installed, 'global', 'join', 'desktop-run.mjs'), harnessRevision });
   return;
  }
  if (receipt) throw Error('The desktop service is missing its saved starter settings.');
  await installHarness(folder, revision);
  if (await install({ quiet: true, paths }) !== 0) throw Error('Could not install the company’s pinned rer.');
  const installed = await realpath(paths.current);
  await saveJson('starter.json', { ...settings, rer: join(installed, 'global', 'rer.mjs') });
  await installService({ ...service, entrypoint: join(installed, 'global', 'join', 'desktop-run.mjs'), harnessRevision: revision });
 } finally { await unlock(); }
}
