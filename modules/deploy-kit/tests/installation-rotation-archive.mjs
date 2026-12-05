import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DatabaseSync } from '../../container/adapters/d1-sqlite.mjs';
import { D1 } from '../../container/adapters/d1.mjs';
import { createPortability, createPortabilityHandler } from '../../portability/index.mjs';
import { exportArchive, fileRecords } from '../../portability/files.mjs';
import { openInstallationValue } from '../../dependencies/installation-seals/index.mjs';
import { installationKeyId } from '../../dependencies/sealing.mjs';
import { main as ownerCli } from '../owner-cli.mjs';
import { ownerDeploy } from '../owner.mjs';
import { reopenInstallationKey } from '../../../cli/deploy-installation-key.mjs';
import { savedSecrets, saveSecrets } from '../../../cli/deploy-secrets.mjs';

const productPolicy = {product:'fixture',replaceableTables:['enrollments']};
export const destinationPolicy = (declaration, policy = productPolicy) => ({...policy, installationSeals: declaration.installationSeals});

export async function captureInterruptedArchive(sqlite, root) {
 const path = join(root, 'interrupted.sqlite');
 sqlite.prepare('VACUUM INTO ?').run(path);
 const db = new D1(path);
 try {
  const service = await createPortability({db, policy:productPolicy});
  const archive = join(root, 'interrupted.rer');
  await exportArchive(service, archive, []);
  return archive;
 } finally { await db.close(); }
}

// The public transfer CLI uses its real HTTP handler with a synthetic owner session.
async function importOverHttp({db, policy, root, archive}) {
 const cookie = 'session=fixture-owner';
 const sessionFile = join(root, 'owner-session');
 await writeFile(sessionFile, cookie, {mode:0o600});
 let handler;
 const server = createServer(async (request, response) => {
  try {
   const result = await handler(new Request(origin + request.url, {
    method:request.method, headers:request.headers,
    ...(['GET','HEAD'].includes(request.method) ? {} : {body:request, duplex:'half'}),
   }));
   response.writeHead(result.status, Object.fromEntries(result.headers));
   response.end(Buffer.from(await result.arrayBuffer()));
  } catch { response.writeHead(500).end(); }
 });
 await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
 const origin = 'http://127.0.0.1:' + server.address().port;
 try {
  handler = await createPortabilityHandler({db, policy, appOrigin:origin,
   authorize:request => request.headers.get('Cookie') === cookie ? 'fixture-owner' : null});
  const cli = fileURLToPath(new URL('../../portability/cli.mjs', import.meta.url));
  const {stdout} = await promisify(execFile)(process.execPath, [cli, 'import', '--yes', '--origin', origin,
   '--from', archive, '--session-file', sessionFile], {env:{},timeout:60000});
  const {id} = JSON.parse(await readFile(archive + '.transfer.json', 'utf8'));
  return {stdout, id};
 } finally {
  server.closeAllConnections();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
 }
}

export async function nativeReads(db, people, store, key) {
 const {results} = await db.prepare('SELECT person,sealed,used_step FROM enrollments ORDER BY person').all();
 assert.deepEqual(results.map(row => row.person), people);
 let opened = 0, untagged = 0;
 for (const row of results) {
  assert.equal(row.used_step, 17);
  if (row.sealed.split('.').length === 2) untagged++;
  try {
   const value = await openInstallationValue({INSTALLATION_KEY:key}, store.domain, row.person, row.sealed);
   assert.ok(value === 'fixture-' + row.person, 'restored factor contents changed');
   opened++;
  } catch (error) {
   if (error.message !== 'installation-seal-unavailable') throw error;
  }
 }
 return {opened, untagged};
}

export async function interruptedRestore(t, {setup, declaration, archive, sourceRoot, store, people, old, next, schema}) {
 const {args, state, fetch, accountId, token} = await setup(t, declaration, {maxRequests:Infinity});
 const root = dirname(args.statePath);
 await ownerDeploy({...args, env:{INSTALLATION_KEY:next}});
 await saveSecrets(root, 'production', {INSTALLATION_KEY:next});
 const path = join(root, 'fresh.sqlite');
 state.databases[0].db.close();
 const sqlite = state.databases[0].db = new DatabaseSync(path);
 await schema(sqlite);
 assert.equal(sqlite.prepare("SELECT name FROM sqlite_master WHERE name='rer_installation_sealed_columns'").get(), undefined);
 const db = new D1(path);
 try {
  // This installation has never rotated and supplies no inventory to portability.
  const policy = productPolicy;
  const {stdout,id} = await importOverHttp({db,policy,root,archive});
  const service = await createPortability({db,policy});
  const status = await service.imports.status(id);
  const replay = await service.imports.finalize(id, {archiveHash:await archiveHash(archive)});
  assert.equal(status.phase, 'complete');
  assert.deepEqual(replay.installationKeyReopen, status.installationKeyReopen);
  const {opened,untagged} = await nativeReads(db,people,store,next);
  const oldReads = await nativeReads(db,people,store,old);
  const notice = stdout.includes('--reopen-installation-key');
  t.diagnostic(`Interrupted archive on fresh B: phase=${status.phase}, rows=${people.length}, B opens=${opened}, A opens=${oldReads.opened}, untagged=${untagged}, receipt rows=${status.installationKeyReopen?.[0]?.rows ?? 0}, CLI recovery notice=${notice}, status matches replay=true`);
  assert.ok(opened > 0 && opened < people.length);
  assert.equal(oldReads.opened, people.length - opened);
  assert.equal(untagged, oldReads.opened);
  const currentId = await installationKeyId(next), retiredId = await installationKeyId(old);
  assert.deepEqual(status.installationKeyReopen, [{table:store.table,column:store.column,verifiedKeyId:null,
   rows:people.length,untagged,keyIds:{[currentId]:opened}}]);
  assert.ok(notice && stdout.includes(currentId) && stdout.includes(store.table + '.' + store.column));
  assert.ok(!stdout.includes(old) && !stdout.includes(next) && !stdout.includes(people[0]));

  await writeFile(join(root, 'deploy.json'), JSON.stringify(declaration));
  const owner = (cmd, flags, env, options) => ownerCli([cmd, '--declaration', 'deploy.json', '--environment', 'production', ...flags],
   {...env,CLOUDFLARE_ACCOUNT_ID:accountId,CLOUDFLARE_API_TOKEN:token}, {cwd:root,fetch,healthOptions:args.healthOptions,notice(){},...options});
  const reopen = () => reopenInstallationKey({root,environment:'production',declaration,env:{},owner,
   state:args.statePath,kid:retiredId,report(){},addSecrets(){}});
  const writes = state.writes.length;
  await assert.rejects(reopen(), {code:'installation_key_unavailable'});
  assert.equal(state.writes.length, writes);
  const custody = await savedSecrets(sourceRoot,'production');
  await saveSecrets(root,'production',{INSTALLATION_KEY_RETIRED:custody.INSTALLATION_KEY_RETIRED});
  await reopen();
  assert.deepEqual(await nativeReads(db,people,store,next), {opened:people.length,untagged:0});
  assert.equal(sqlite.prepare('SELECT verified_kid FROM rer_installation_sealed_columns').get().verified_kid, currentId);
  assert.ok(!(await savedSecrets(root,'production')).INSTALLATION_KEY_PREVIOUS);
  assert.ok(!state.settings.bindings.some(binding => binding.name === 'INSTALLATION_KEY_PREVIOUS'));
  t.diagnostic(`Reopened fresh B with retained A custody: B opens=${people.length}, all used_step values preserved, previous binding removed`);
 } finally { await db.close(); }
}

async function archiveHash(path) {
 for await (const record of fileRecords(path)) if (record.kind === 'closing') return record.archiveHash;
 throw new Error('fixture archive has no closing record');
}
