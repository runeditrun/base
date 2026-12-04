import { createHash, randomBytes } from 'node:crypto';
import { lstat, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Api, identifier, originUrl } from '../../cli/business/api.mjs';
import { fileCredentialStore } from '../../cli/business/credential-file.mjs';
import { deviceName, operatingSystem, workingFolder } from '../../cli/business/device.mjs';
import { checkJoinService, installService } from '../../cli/business/service.mjs';
import { loadState, lockPairing, saveJson, saveState, stateDirectory, credentialHandle } from '../../cli/business/state.mjs';
import { applyRerHome } from '../../cli/rer-home.mjs';
import { install } from '../cli/install.mjs';
import { layout } from '../cli/layout.mjs';
import { ownRoot } from '../package-info.mjs';
import { companyFolder, installHarness, signedInAgent } from './runtime.mjs';

const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const codePattern = new RegExp(`^bz_join_(${uuid})_[a-f0-9-]{72}$`);
const digest = value => createHash('sha256').update(value).digest('hex');
const usage = 'Usage: rer join CODE [--origin URL]\nConnect one computer using the command on your Business Setup page.';

async function recoverOrRedeem({ code, origin, businessId, agent, folder, store, handle, joinService }) {
 const state = await loadState();
 const current = await store.get(handle);
 if (state) {
  if (!current || state.revoked || state.origin !== origin || state.businessId !== businessId || state.joinService !== joinService) {
   throw Error('This folder already holds a Business connection. Disconnect from that folder before joining again.');
  }
  await new Api(origin, current).get('/api/business/executors/self').catch(error => {
   if (error.status === 401) throw Error('This computer was disconnected. Run rer business disconnect in the company folder, then join with a new code.');
   throw error;
  });
  return state;
 }
 const pending = join(stateDirectory(), 'join-pending.json');
 const codeHash = digest(code);
 const previous = await readFile(pending, 'utf8').then(JSON.parse).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
 });
 const credential = previous?.codeHash === codeHash && current ? current : 'bz_device_' + randomBytes(32).toString('base64url');
 if (credential !== current) {
  // Mark the code only after the new credential is durable; a retry after a lost response uses the same credential.
  await store.set(handle, credential);
  await saveJson('join-pending.json', { codeHash });
 }
 const name = deviceName();
 const result = await new Api(origin).post('/api/business/executors/join-codes/redeem', {
  key: code, device_credential: credential, os: operatingSystem(), agent_kind: agent.kind, capabilities: [],
  ...(name ? { device_name: name } : {}), working_folder: workingFolder(folder),
 }, { quiet: true });
 if (result?.status !== 'paired' || result.business_id !== businessId || !/^[a-f0-9]{40}$/.test(result.harness_revision)) {
  throw Error('Business returned an invalid join response.');
 }
 const paired = { version: 1, credentialVersion: 2, origin, businessId, executorId: identifier(result.executor_id),
  workingFolder: folder, vendorHandles: [], awakeConsent: false, harnessRevision: result.harness_revision, joinService };
 await saveState(paired);
 await unlink(pending).catch(error => { if (error.code !== 'ENOENT') throw error; });
 await new Api(origin, credential).get('/api/business/executors/self');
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
 const joinService = digest(JSON.stringify([origin, businessId])).slice(0, 24);
 const folder = await companyFolder(businessId + (origin === originUrl() ? '' : '-' + joinService));
 const home = join(folder, '.rer-home');
 const env = { ...agent.env, RER_HOME: home, PLAYWRIGHT_BROWSERS_PATH: join(folder, '.pw-browsers') };
 applyRerHome(env, folder);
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
  const starter = join(harness, 'starter', 'main.mjs');
  if (!(await lstat(starter)).isFile()) throw Error('The approved harness needs a regular starter file.');
  await saveJson('starter.json', {
   folder, harness, agent: { kind: agent.kind, bin: agent.bin }, node: process.execPath,
   rer: join(paths.current, 'global', 'rer.mjs'), origin,
   env: { ...env, PATH: `${paths.bin}:${env.PATH}`, RER_BUSINESS_CREDENTIAL_DIR: credentials },
  });
  await installService({ consent: true, joinId: joinService, entrypoint: starter });
  process.stdout.write('Connected. Your background helper is running and will start the first agent session.\n');
 } finally {
  await unlock();
 }
}

export async function joinCommand(args) {
 if (args.length === 1 && ['--help', '-h'].includes(args[0])) { process.stdout.write(usage + '\n'); return 0; }
 const [code, option, address] = args;
 const businessId = typeof code === 'string' ? codePattern.exec(code)?.[1] : null;
 if (!businessId || (args.length !== 1 && !(args.length === 3 && option === '--origin' && address))) {
  process.stderr.write(usage + '\n');
  return 2;
 }
 try {
  await joinBusiness(code, originUrl(address), businessId);
  return 0;
 } catch (error) {
  const message = String(error.message).replaceAll(code, '[join code]');
  process.stderr.write(message + '\n');
  return error.exitCode ?? 1;
 }
}
