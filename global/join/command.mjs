import { createHash, randomBytes } from 'node:crypto';
import { readFile, realpath, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Api, identifier, originUrl } from '../../cli/business/api.mjs';
import { fileCredentialStore } from '../../cli/business/credential-file.mjs';
import { deviceName, operatingSystem, workingFolder } from '../../cli/business/device.mjs';
import { redact, unconfirmed } from '../../cli/business/errors.mjs';
import { readSecret } from '../../cli/business/keychain.mjs';
import { businessUuid, joinFolderName, joinServiceId } from '../../cli/business/join-state.mjs';
import { revokedByServer } from '../../cli/business/local-commands.mjs';
import { checkJoinService, installService } from '../../cli/business/service.mjs';
import { loadJoinPending, loadState, loadStarterWakes, lockPairing, saveJson, saveState, stateDirectory, credentialHandle } from '../../cli/business/state.mjs';
import { applyRerHome } from '../../cli/rer-home.mjs';
import { install } from '../cli/install.mjs';
import { layout } from '../cli/layout.mjs';
import { ownRoot } from '../package-info.mjs';
import { checkPython, companyFolder, privateDirectory, signedInAgent } from './runtime.mjs';
import { installHarness } from './harness.mjs';

const codePattern = new RegExp(`^bz_join_(${businessUuid})_[a-f0-9-]{72}$`);
const digest = value => createHash('sha256').update(value).digest('hex');
const usage = 'Usage: rer join [--origin URL]\nEnter the one-use code from your Business Setup page at the hidden prompt.';

async function readCode() {
 if (process.stdin.isTTY) return readSecret({ prompt: 'Business join code (hidden): ' });
 const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
 for await (const line of lines) return line;
 return '';
}

async function confirmDevice(state, credential) {
 try { await new Api(state.origin, credential).get('/api/business/executors/self'); }
 catch (error) {
  if (error.deviceUnauthorized) await revokedByServer(state);
  throw error;
 }
}

async function recoverOrRedeem({ code, origin, businessId, agent, folder, store, handle, joinService }) {
 const state = await loadState();
 const current = await store.get(handle);
 const codeHash = digest(code);
 if (state) {
  if (!current || state.revoked || state.origin !== origin || state.businessId !== businessId || state.joinService !== joinService) {
   throw Error('This folder already holds a Business connection. Disconnect from that folder before joining again.');
  }
  await confirmDevice(state, current);
  if (!state.joinCodeHash) throw Error('This computer used an earlier join command. Disconnect in the company folder, then use a new code.');
  if (state.joinCodeHash !== codeHash) throw Error('This computer is already connected. The new code was not used.');
  return state;
 }
 const pending = join(stateDirectory(), 'join-pending.json');
 const previous = await loadJoinPending();
 if (previous && previous.codeHash !== codeHash) throw Error('An earlier join is still pending here. Run rer business disconnect in the company folder before trying a new code.');
 // Record the credential's identity first so disconnect can revoke it even
 // if the server commits the pairing and the response never reaches rer.
 if (!previous?.origin) await saveJson('join-pending.json', { codeHash, origin, businessId, credentialVersion: 2, joinService });
 const credential = current ?? 'bz_device_' + randomBytes(32).toString('base64url');
 if (!current) await store.set(handle, credential);
 const name = deviceName();
 const result = await new Api(origin).post('/api/business/executors/join-codes/redeem', {
  key: code, device_credential: credential, os: operatingSystem(), agent_kind: agent.kind, capabilities: [],
  ...(name ? { device_name: name } : {}), working_folder: workingFolder(folder),
 }, { quiet: true });
 if (result?.status !== 'paired' || result.business_id !== businessId || !/^[a-f0-9]{40}$/.test(result.harness_revision)) {
  throw unconfirmed('Business returned an invalid join response.');
 }
 const paired = { version: 1, credentialVersion: 2, origin, businessId, executorId: identifier(result.executor_id),
  workingFolder: folder, vendorHandles: [], awakeConsent: false, harnessRevision: result.harness_revision,
  joinService, joinCodeHash: codeHash, setupComplete: result.setup_complete === true };
 await saveState(paired);
 await unlink(pending).catch(error => { if (error.code !== 'ENOENT') throw error; });
 await confirmDevice(paired, credential);
 return paired;
}

async function joinBusiness(code, origin, businessId) {
 if (!['darwin', 'linux'].includes(process.platform)) throw Error('Join needs macOS or Linux with a user service manager.');
 // An installed package can outlast npm's transient npx cache. The source
 // tree is never copied to the company's runnable installation.
 const manifest = JSON.parse(await readFile(join(ownRoot, 'package.json'), 'utf8'));
 if (manifest.name !== '@runeditrun/rer') throw Error('Run join with the packaged @runeditrun/rer CLI.');
 await checkJoinService();
 const agent = await signedInAgent();
 await checkPython(agent.env);
 const joinService = joinServiceId(origin, businessId);
 const folder = await companyFolder(joinFolderName(origin, businessId, joinService));
 const home = join(folder, '.rer-home');
 const env = { ...agent.env, RER_HOME: home, PLAYWRIGHT_BROWSERS_PATH: join(folder, '.pw-browsers') };
 applyRerHome(env, folder);
 if (env.RER_BUSINESS_STATE_DIR !== join(home, 'business')) throw Error('This folder already uses an earlier Business connection. Run rer business disconnect in the company folder before joining.');
 await privateDirectory(env.RER_BUSINESS_STATE_DIR);
 const credentials = join(env.RER_BUSINESS_STATE_DIR, 'credentials');
 Object.assign(process.env, env, { RER_BUSINESS_CREDENTIAL_DIR: credentials, XDG_BIN_HOME: join(home, 'bin') });
 process.chdir(folder);
 const store = fileCredentialStore(credentials), handle = credentialHandle(origin, businessId);
 await store.check();
 const unlock = await lockPairing();
 try {
  process.stdout.write(`Company folder: ${folder}\nConnecting this computer…\n`);
  const paired = await recoverOrRedeem({ code, origin, businessId, agent, folder, store, handle, joinService });
  const harness = await installHarness(folder, paired.harnessRevision);
  if (await install({ quiet: true }) !== 0) throw Error('Could not install the pinned rer package for this Business.');
  const paths = layout();
  const installed = await realpath(paths.current);
  if (paired.setupComplete && !await loadStarterWakes()) await saveJson('starter-wakes.json', {});
  await saveJson('starter.json', {
   folder, harness, agent: { kind: agent.kind, bin: agent.bin }, node: process.execPath,
   rer: join(installed, 'global', 'rer.mjs'), origin,
   env: { ...env, PATH: `${paths.bin}:${env.PATH}`, RER_BUSINESS_CREDENTIAL_DIR: credentials },
  });
  await installService({ consent: true, joinId: joinService, entrypoint: join(installed, 'global', 'join', 'start.mjs'), harnessRevision: paired.harnessRevision });
  process.stdout.write('Connected. Your background helper is running and will start the first agent session.\n');
 } finally {
  await unlock();
 }
}

export async function joinCommand(args) {
 if (args.length === 1 && ['--help', '-h'].includes(args[0])) { process.stdout.write(usage + '\n'); return 0; }
 const [option, address] = args;
 if (args.length && !(args.length === 2 && option === '--origin' && address)) {
  process.stderr.write(usage + '\n');
  return 2;
 }
 let code;
 try {
  const origin = originUrl(address);
  code = await readCode();
  const businessId = codePattern.exec(code)?.[1];
  if (!businessId) { process.stderr.write('Enter a valid one-use code from Business Setup.\n'); return 2; }
  await joinBusiness(code, origin, businessId);
  return 0;
 } catch (error) {
  const message = redact(code ? String(error.message).replaceAll(code, '[join code]') : String(error.message));
  process.stderr.write(message + '\n');
  return error.exitCode ?? 1;
 }
}
