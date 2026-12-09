import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ownerProvider } from '../modules/deploy-kit/tests/owner-provider.mjs';
import { packageBuild } from '../modules/deploy-kit/prepare.mjs';
import { isolatedOwnerDeploy } from './isolated-deploy-controller.mjs';
import { parse } from './parse.mjs';

const base = resolve(import.meta.dirname, '..');
const ledger = 'seed_ext_migrations';

// A seed whose D1 also carries an owner migration ledger (Lamp's migrations/ext under lamp_ext_migrations) deploys
// isolated: the build packages both directories, and the controller applies the core migrations, then the owner
// files into their own Wrangler-shaped ledger, against the fake Cloudflare edge.
test('isolated deploy applies a declared owner migration ledger after the core migrations, and a repeat applies nothing', async t => {
 const parent = await realpath(await mkdtemp(join(tmpdir(), 'rer-owner-ledger-')));
 const checkout = join(parent, 'checkout'), control = join(parent, 'control'), settings = join(parent, 'settings.env');
 const provider = ownerProvider();
 const saved = {...process.env};
 t.after(async () => { provider.close(); for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); await rm(parent, {recursive:true, force:true}); });
 Object.assign(process.env, {CLOUDFLARE_ACCOUNT_ID:provider.accountId, CLOUDFLARE_API_TOKEN:provider.token});
 delete process.env.RER_DEPLOY_TRUST;
 await mkdir(control, {mode:0o700});

 const declaration = JSON.parse(await readFile(join(base, 'default-seed/deploy.json'), 'utf8'));
 declaration.secrets.find(item => item.binding === 'MAIL_API_KEY').optional = true;
 // The Worker keeps its workers.dev origin, which isolated owner sign-in needs.
 delete declaration.publicOriginSetting;
 declaration.d1 = [{binding:'DB', ownerMigrations:[{directory:'migrations/ext', ledger}]}];
 await writeFile(join(control, 'deploy.json'), JSON.stringify(declaration), {mode:0o600});
 await cp(join(base, 'default-seed/rer-setup.json'), join(control, 'rer-setup.json'));
 const worker = 'default-seed-reference-production';
 await writeFile(join(control, 'target.json'), JSON.stringify({project:declaration.project, environment:'production', worker, ownerPath:'/auth/bootstrap', returnTo:'/', mailOffSignIn:'rer signin'}), {mode:0o600});
 await writeFile(settings, 'OWNER_EMAIL=owner@example.com\nMAIL_PROVIDER=none\n', {mode:0o600});

 // The built checkout: a Worker, core migrations and the owner directory (a note beside the SQL is not a migration).
 const write = async (path, text) => { await mkdir(join(checkout, path, '..'), {recursive:true}); await writeFile(join(checkout, path), text); };
 await write('dist/server/wrangler.json', JSON.stringify({main:'index.js', no_bundle:true, rules:[{type:'ESModule', globs:['**/*.js', '**/*.mjs']}]}));
 await write('dist/server/index.js', 'export default {fetch(){return new Response("app")}}');
 await write('dist/client/index.html', 'page');
 await write('migrations/core/0001_items.sql', 'CREATE TABLE items(id TEXT PRIMARY KEY);');
 await write('migrations/core/0002_notes.sql', 'CREATE TABLE notes(id TEXT PRIMARY KEY, item TEXT REFERENCES items(id));');
 await write('migrations/ext/0001_import_settings.sql', 'CREATE TABLE import_settings(id TEXT PRIMARY KEY)');
 await write('migrations/ext/0002_import_items.sql', 'CREATE TABLE import_items(id TEXT PRIMARY KEY, item TEXT REFERENCES items(id));\n-- trailing note');
 await write('migrations/ext/README.md', 'Imported from Statuspage.');
 const source = {sha:'a'.repeat(40), tree:'b'.repeat(40)};
 const build = async () => packageBuild({root:checkout, source, runIdentity:{id:'0', attempt:'1'}, productDirectory:'', declaration});
 let artifact = await build();
 assert.deepEqual(artifact.migrations.map(({binding, ledger, name}) => [binding, ledger, name]), [
  ['DB', undefined, '0001_items.sql'], ['DB', undefined, '0002_notes.sql'],
  ['DB', ledger, '0001_import_settings.sql'], ['DB', ledger, '0002_import_items.sql']]);

 t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
  const url = new URL(input), method = init.method ?? 'GET';
  if (url.hostname === `${worker}.fixture-account.workers.dev` && url.pathname !== '/health') {
   if (url.pathname === '/auth/bootstrap') return new Response(null, {status:303, headers:{location:'/', 'set-cookie':'session=fixture; Path=/'}});
   if (url.pathname === '/auth/signout') return new Response(null, {status:204});
   if (url.pathname === '/api/identity/setup-status') return Response.json({setupRequired:false});
   if (method === 'GET') return new Response('<!doctype html><title>app</title>', {headers:{'content-type':'text/html'}});
  }
  return provider.fetch(input, init);
 });
 const deploy = (product = () => artifact) => isolatedOwnerDeploy({root:checkout, controlRoot:control, source, out:{progress(){}},
  options:parse(['deploy', '--cwd', checkout, '--env-file', settings, '--non-interactive', '--json']),
  prepare:async inputs => ({declaration:{...declaration}, owner:{path:'/auth/bootstrap', returnTo:'/'}, mailProvider:inputs.mailProvider, artifact:product()})});
 const imports = () => provider.state.writes.filter(item => item.path.endsWith('/import'));

 // The build never chooses a table: a file under a ledger the approved declaration lacks is refused before any write.
 for (const table of ['d1_migrations', 'other_migrations']) {
  await assert.rejects(deploy(() => ({...artifact, migrations:artifact.migrations.map(item => item.ledger ? {...item, ledger:table} : item)})), /undeclared-migration-binding/);
 }
 assert.deepEqual([provider.state.writes.length, provider.state.databases.length], [0, 0]);

 await deploy();
 const [{db}] = provider.state.databases;
 const rows = table => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
 assert.deepEqual(rows('d1_migrations').map(row => [row.name, row.state]), [['0001_items.sql', 'applied'], ['0002_notes.sql', 'applied']]);
 // Wrangler's ledger, as Base's owner-migrations runner leaves it: id, name, applied_at, one row per file.
 assert.deepEqual(db.prepare(`SELECT name, type, pk FROM pragma_table_info('${ledger}') ORDER BY cid`).all().map(row => ({...row})),
  [{name:'id', type:'INTEGER', pk:1}, {name:'name', type:'TEXT', pk:0}, {name:'applied_at', type:'TIMESTAMP', pk:0}]);
 assert.deepEqual(rows(ledger).map(row => row.name), ['0001_import_settings.sql', '0002_import_items.sql']);
 // Core first, then the owner files each in its own import, with its ledger row; an archive orders the two ledgers by time.
 assert.deepEqual(imports().slice(-2).map(item => item.body.sql.includes(`INSERT INTO "${ledger}"(name, applied_at)`)), [true, true]);
 const lastCore = rows('d1_migrations').at(-1).applied_at;
 assert.ok(rows(ledger).every(row => row.applied_at > lastCore), 'owner rows come after the core rows');
 assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name IN ('import_settings','import_items')").all().length === 2);
 const record = JSON.parse(await readFile(join(control, '.rer/deploy/production.json'), 'utf8'));
 assert.deepEqual(record.receipt.migrations.map(({binding, ledger:table, applied}) => [binding, table, applied]), [
  ['DB', undefined, ['0001_items.sql', '0002_notes.sql']], ['DB', ledger, ['0001_import_settings.sql', '0002_import_items.sql']]]);

 // A repeat of the same build applies nothing.
 const before = imports().length;
 await deploy();
 assert.equal(imports().length, before);
 assert.equal(rows(ledger).length, 2);

 // A file the trusted runner applied (Wrangler's name-only row) is not applied again; the next one is.
 db.exec(`INSERT INTO ${ledger}(name) VALUES ('0003_import_runs.sql'); CREATE TABLE import_runs(id TEXT PRIMARY KEY);`);
 await write('migrations/ext/0003_import_runs.sql', 'CREATE TABLE import_runs(id TEXT PRIMARY KEY);');
 await write('migrations/ext/0004_import_marks.sql', 'CREATE TABLE import_marks(id TEXT PRIMARY KEY);');
 artifact = await build();
 await deploy();
 assert.deepEqual(rows(ledger).map(row => row.name), ['0001_import_settings.sql', '0002_import_items.sql', '0003_import_runs.sql', '0004_import_marks.sql']);
 assert.deepEqual(imports().slice(before).map(item => /CREATE TABLE (\w+)/.exec(item.body.sql)[1]), ['import_marks']);

 // A ledger row naming a file this build lacks is refused before any write.
 const writes = provider.state.writes.length;
 await rm(join(checkout, 'migrations/ext/0004_import_marks.sql'));
 artifact = await build();
 await assert.rejects(deploy(), /changed-owner-migration-history/);
 assert.equal(provider.state.writes.length, writes);
});
