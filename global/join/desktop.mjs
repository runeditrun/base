import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { applyRerHome } from '../../cli/rer-home.mjs';
import { credentialDirectory } from '../../cli/business/credential-file.mjs';
import { installService, resumeService } from '../../cli/business/service.mjs';
import { saveJson, stateDirectory, lockPairing } from '../../cli/business/state.mjs';
import { install } from '../cli/install.mjs';
import { layout } from '../cli/layout.mjs';
import { ownRoot } from '../package-info.mjs';
import { installHarness } from './harness.mjs';
import { checkPython, signedInAgent } from './runtime.mjs';

// The release includes the exact harness reviewed for ordinary desktop permissions.
const revision = 'f3a8b109ad596b083316471502d0cc394c213756';

export async function installDesktop(state, self) {
 const kind = self.device?.agent_kind?.value;
 if (!['codex', 'claude'].includes(kind)) throw Error('The desktop helper needs the Claude Code or Codex agent that paired this computer.');
 const folder = state.workingFolder, home = join(folder, '.rer-home');
 if (stateDirectory() !== join(home, 'business')) throw Error('Desktop management needs this pairing in the company folder’s .rer-home/business. The existing pairing was kept.');
 if (JSON.parse(await readFile(join(ownRoot, 'package.json'), 'utf8')).name !== '@runeditrun/rer') throw Error('Use the packaged rer from the Business Connect command to install the desktop helper.');
 const unlock = await lockPairing();
 try {
  if (await resumeService({ joinId: state.desktopService })) return;
  const agent = await signedInAgent(kind);
  await checkPython(agent.env);
  const harness = await installHarness(folder, revision);
  const env = { ...agent.env, RER_HOME: home, XDG_BIN_HOME: join(home, 'bin') };
  applyRerHome(env, folder);
  const creds = credentialDirectory();
  if (creds) env.RER_BUSINESS_CREDENTIAL_DIR = creds;
  // Install this very package under the paired company, away from the npx cache.
  const paths = layout(env);
  if (await install({ quiet: true, paths }) !== 0) throw Error('Could not install the company’s pinned rer.');
  const installed = await realpath(paths.current);
  await saveJson('starter.json', { desktop: true, folder, harness, agent: { kind, bin: agent.bin }, node: process.execPath,
   rer: join(installed, 'global', 'rer.mjs'), origin: state.origin, env: { ...env, PATH: paths.bin + ':' + env.PATH } });
  await installService({ consent: true, joinId: state.desktopService, startStopped: true, entrypoint: join(installed, 'global', 'join', 'desktop-run.mjs'), harnessRevision: revision });
 } finally { await unlock(); }
}
