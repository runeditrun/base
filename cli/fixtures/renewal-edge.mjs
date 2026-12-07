// `rer business run --grant G -- rer deploy` as a person's agent runs it, in real processes, with only the network edge
// replaced: a Business that exchanges and revokes Cloudflare leases (the platform's route and answers), and a Cloudflare
// account (the deploy kit's SQLite-backed fake) that honours only a lease's credential, only while that lease is live.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { credentialHandle, saveState } from '../business/state.mjs';
import { createCredentialStore } from '../business/keychain.mjs';
import { ownerProvider } from '../../modules/deploy-kit/tests/owner-provider.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const listen = async (t, handler) => {
 const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  await handler(request, body, response);
 });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
 return `http://127.0.0.1:${server.address().port}`;
};
const json = (response, status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };

/** `leaseMs`: each lease's life. `ingestMs`: how long each D1 import takes. `migrations`: their count. `pad`: extra
 * statements in each migration, so the deploy kit's grouped imports (at most 1,000 statements) hold fewer files. */
export async function renewalEdge(t, { leaseMs, ingestMs = 0, migrations = 3, pad = 0 }) {
 const root = await realpath(await mkdtemp(join(tmpdir(), 'rer-renewal-edge-')));
 t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
 const provider = ownerProvider({ creationDates: true });
 t.after(() => provider.close());
 // What happened at the edge, in order: exchanges, revocations, and every provider call made with a lease credential.
 const events = [], leases = new Map(), uses = [];
 const plan = { refuse: new Set(), lose: new Set(), otherAccount: new Set(), expire: new Set(), unconfirmed: new Set() };
 const business = { id: 'biz_renewal', executor: 'exe_renewal', grant: 'grant-renewal' };
 const device = randomBytes(32).toString('hex');

 const platform = await listen(t, async (request, body, response) => {
  if (request.headers.authorization !== `Bearer ${device}`) return json(response, 401, { error: 'unknown credential' });
  if (request.method === 'POST' && request.url === '/api/business/executors/cloudflare-token') {
   const { grant_id, lease_id } = JSON.parse(body), number = events.filter(event => event.kind === 'exchange').length + 1;
   events.push({ kind: 'exchange', number, lease: lease_id, at: Date.now() });
   if (plan.lose.has(number)) return request.socket.destroy();
   if (plan.refuse.has(number)) return json(response, 403, { error: 'This grant was stopped in Business.', code: 'business_grant_unavailable' });
   const lease = { lease_id, grant_id, business_id: business.id, executor_id: business.executor, account_id: plan.otherAccount.has(number) ? 'f'.repeat(32) : provider.accountId,
    credential: 'cflease_' + randomBytes(24).toString('hex'), cleanup_status: 'active', provider_credential_revoked: false,
    credential_expires_at: new Date(Date.now() + leaseMs).toISOString() };
   leases.set(lease_id, { ...lease, number });
   return json(response, 200, lease);
  }
  const revoke = /^\/api\/business\/executors\/cloudflare-token\/([a-f0-9-]{36})\/revoke$/.exec(request.url);
  if (request.method === 'POST' && revoke) {
   const lease = leases.get(revoke[1]);
   events.push({ kind: 'revoke', lease: revoke[1], number: lease?.number, at: Date.now() });
   if (!lease) return json(response, 200, { lease_id: revoke[1], cleanup_status: 'expired', provider_credential_revoked: false });
   if (plan.unconfirmed.has(lease.number)) return json(response, 200, {lease_id:lease.lease_id, cleanup_status:'unconfirmed'});
   if (plan.expire.has(lease.number)) {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(lease.credential_expires_at) - Date.now()) + 10));
    events.push({kind:'expiry',lease:lease.lease_id,number:lease.number,at:Date.now()});
    return json(response, 200, {lease_id:lease.lease_id, cleanup_status:'expired',provider_credential_revoked:false});
   }
   lease.revoked ??= Date.now();
   return json(response, 200, { lease_id: lease.lease_id, cleanup_status: 'revoked', provider_credential_revoked: true });
  }
  json(response, 404, { error: 'not here' });
 });

 const edge = await listen(t, async (request, body, response) => {
  const { url, method, redirect, headers, body: sent } = JSON.parse(body);
  const bearer = /^Bearer (cflease_\w+)$/.exec(headers.Authorization ?? '')?.[1];
  if (bearer) {
   const lease = [...leases.values()].find(item => item.credential === bearer);
   const live = lease && !lease.revoked && Date.now() < Date.parse(lease.credential_expires_at);
   uses.push({ number: lease?.number, live, at: Date.now() });
   if (!live) return json(response, 200, { status: 401, headers: { 'content-type': 'application/json' }, base64: Buffer.from(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] })).toString('base64') });
   headers.Authorization = `Bearer ${provider.token}`;
  }
  let init = { method, redirect, headers };
  if (sent?.text !== undefined) init.body = sent.text;
  if (sent?.base64 !== undefined) init.body = Buffer.from(sent.base64, 'base64');
  if (sent?.form) {
   init.body = new FormData();
   for (const part of sent.form) part.text !== undefined ? init.body.append(part.name, part.text) : init.body.append(part.name, new File([Buffer.from(part.base64, 'base64')], part.filename, { type: part.type }));
  }
  if (ingestMs && /\/d1\/database\/[^/]+\/import$/.test(new URL(url).pathname) && JSON.parse(init.body).action === 'ingest') await new Promise(resolve => setTimeout(resolve, ingestMs));
  try {
   const reply = await provider.fetch(url, init);
   json(response, 200, { status: reply.status, headers: Object.fromEntries(reply.headers), base64: Buffer.from(await reply.arrayBuffer()).toString('base64') });
  } catch { json(response, 200, { lost: true }); }
 });

 // A seed checkout whose every migration also records that it ran, so a second run of one would show.
 const checkout = join(root, 'seed');
 for (const path of ['dist/server', 'dist/client', 'migrations/core']) await mkdir(join(checkout, path), { recursive: true });
 await writeFile(join(checkout, 'dist/server/wrangler.json'), JSON.stringify({ main: 'index.js', no_bundle: true, rules: [{ type: 'ESModule', globs: ['**/*.js', '**/*.mjs'] }] }));
 await writeFile(join(checkout, 'dist/server/index.js'), 'export default {fetch(){}}');
 await writeFile(join(checkout, 'dist/client/index.html'), 'app');
 await writeFile(join(checkout, 'deploy.json'), JSON.stringify({ version: 1, project: 'tests/renewal', compatibilityDate: '2026-09-08', r2: [], d1: [{ binding: 'DB' }] }));
 for (let index = 1; index <= migrations; index++) {
  const name = `${String(index).padStart(4, '0')}_step.sql`;
  const padding = Array.from({ length: pad }, (_, row) => `INSERT INTO step_${index}(id) VALUES ('${row}');\n`).join('');
  await writeFile(join(checkout, 'migrations/core', name), `${index === 1 ? 'CREATE TABLE runs(name TEXT NOT NULL);\n' : ''}CREATE TABLE step_${index}(id TEXT PRIMARY KEY);\nINSERT INTO runs(name) VALUES ('${name}');\n${padding}`);
 }
 await writeFile(join(checkout, '.node-version'), process.versions.node + '\n');
 await writeFile(join(checkout, 'package.json'), JSON.stringify({ version: '1.4.2', engines: { node: process.versions.node }, packageManager: 'pnpm@10.12.4' }));
 await writeFile(join(checkout, '.gitignore'), 'dist/\n.rer/\n.seed/\n');
 await writeFile(join(checkout, 'adapter.mjs'), `import {ownerDeploy} from ${JSON.stringify(new URL('../deploy.mjs', import.meta.url).href)};
import {appendFile} from 'node:fs/promises';
const log = step => appendFile(new URL('./dist/steps', import.meta.url), step+'\\n');
const lifecycle = {run:()=>log('build'),settings:{},hooks:{}};
const deploy = ownerDeploy('deploy.json',lifecycle);
export const commandAdapter = {...lifecycle,deploy:Object.assign(async context => {
 await log('enter');
 const result = await deploy(context);
 await log('return');
 return result;
}, deploy)};`);
 await writeFile(join(checkout, 'OPERATIONS.json'), JSON.stringify({ version: 2, project: 'tests/renewal', runtime: { requirements: [] }, requiredEnvironment: [], seedContract: { version: 1, profile: 'first-party', adapter: 'adapter.mjs' },
  commands: { deploy: { argv: ['node', 'adapter.mjs'], inputs: ['adapter.mjs', 'deploy.json'], effects: 'Deploy the fixture to the fake Cloudflare account.' } } }));
 const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: checkout, stdio: 'pipe' });
 git('init', '-q'); git('add', '.'); git('commit', '-qm', 'fixture');

 // The computer's pairing, as `rer business connect` leaves it, and `rer` on PATH.
 const bin = join(root, 'bin');
 await mkdir(bin);
 await symlink(join(repo, 'bin/rer.mjs'), join(bin, 'rer'));
 const env = { PATH: `${bin}:${process.env.PATH}`, HOME: process.env.HOME, CI: 'true', RER_DEPLOY_TRUST: 'operator-trusted',
  RER_BUSINESS_STATE_DIR: join(root, 'state'), RER_BUSINESS_CREDENTIAL_DIR: join(root, 'credentials'), RER_JOBS_DIR: join(root, 'jobs'),
  NODE_OPTIONS: `--import=${new URL('./forward-fetch.mjs', import.meta.url).href}`, RER_TEST_PROVIDER_EDGE: edge };
 const saved = { ...process.env };
 Object.assign(process.env, { RER_BUSINESS_STATE_DIR: env.RER_BUSINESS_STATE_DIR, RER_BUSINESS_CREDENTIAL_DIR: env.RER_BUSINESS_CREDENTIAL_DIR });
 try {
  await saveState({ origin: platform, businessId: business.id, executorId: business.executor, credentialVersion: 2 });
  await createCredentialStore().set(credentialHandle(platform, business.id), device);
 } finally { for (const key of ['RER_BUSINESS_STATE_DIR', 'RER_BUSINESS_CREDENTIAL_DIR']) saved[key] === undefined ? delete process.env[key] : process.env[key] = saved[key]; }

 /** Run `rer business run --grant G -- <command>` (default: the plain deploy) to its end. `onStderr` sees output as it comes. */
 const run = ({ command = [join(bin, 'rer'), 'deploy', '--cwd', checkout, '--environment', 'production'], onStderr, environment } = {}) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [join(repo, 'bin/rer.mjs'), 'business', 'run', '--grant', business.grant, '--', ...command], { cwd: checkout, env:{...env,...environment}, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; onStderr?.(String(chunk), child); });
  child.on('error', reject);
  child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
 });
 const db = () => provider.state.databases[0]?.db;
 const rows = (sql, table) => db()?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) ? db().prepare(sql).all().map(row => ({ ...row })) : [];
 return {
  root, checkout, provider, events, uses, plan, business, run,
  hookCalls: async () => (await readFile(join(checkout, 'dist/steps'), 'utf8')).trim().split('\n'),
  exchanges: () => events.filter(event => event.kind === 'exchange'),
  // How many times each migration's own work ran in D1, and what the ledger holds.
  runs: () => rows("SELECT name, count(*) AS times FROM runs GROUP BY name ORDER BY name", 'runs'),
  ledger: () => rows('SELECT name, state FROM d1_migrations ORDER BY name', 'd1_migrations'),
  uploads: () => provider.state.calls.filter(call => call.method === 'PUT' && /^\/workers\/scripts\/[^/]+$/.test(call.path ?? '')).length,
 };
}
