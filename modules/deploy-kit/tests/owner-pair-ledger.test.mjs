import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main } from '../owner-cli.mjs';
import { ownerProvider } from './owner-provider.mjs';

const ledger = 'lamp_ext_migrations';

// Lamp's shape on the one deploy route: an app Worker with a companion public page Worker, and a D1 that also carries
// an owner migration ledger. One deploy uploads page, app, page, applies core then owner files, a repeat changes
// nothing, and removal deletes the page before the app.
test('rer deploy uploads a declared public Worker beside the app and applies an owner migration ledger after the core migrations', async t => {
  const provider = ownerProvider(); t.after(() => provider.close());
  const root = await realpath(await mkdtemp(join(tmpdir(), 'owner-pair-'))); t.after(() => rm(root, { recursive: true, force: true }));
  const write = async (path, text) => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), text); };
  await write('dist/server/wrangler.json', JSON.stringify({ main: 'index.js', no_bundle: true, rules: [{ type: 'ESModule', globs: ['**/*.js', '**/*.mjs'] }] }));
  await write('dist/server/index.js', 'export class PageCache {} export default {fetch(){return new Response("lamp")}};');
  await write('dist/client/index.html', '<h1>Lamp</h1>');
  await write('migrations/core/0001_items.sql', 'CREATE TABLE items(id TEXT PRIMARY KEY);');
  await write('migrations/ext/0001_import_settings.sql', 'CREATE TABLE import_settings(id TEXT PRIMARY KEY)');
  await write('migrations/ext/0002_import_items.sql', 'CREATE TABLE import_items(id TEXT PRIMARY KEY, item TEXT REFERENCES items(id));\n-- trailing note');
  await write('migrations/ext/README.md', 'Imported from Statuspage.');
  await write('deploy.json', JSON.stringify({ version: 1, project: 'runeditrun/lamp', compatibilityDate: '2026-09-08', compatibilityFlags: ['nodejs_compat'],
    d1: [{ binding: 'DB', ownerMigrations: [{ directory: 'migrations/ext', ledger }] }], durableObjects: [{ binding: 'PAGES', className: 'PageCache', storage: 'sqlite' }],
    secrets: [{ binding: 'SESSION_SECRET', environment: 'SESSION_SECRET' }], crons: [], vars: {},
    publicWorker: { suffix: 'page', hostSetting: 'PAGE_HOST', appHostSetting: 'APP_HOST', serviceBinding: 'PUBLIC_PAGE_WORKER' } }));
  await write('.gitignore', 'dist/\n.rer/\n');
  const git = (...args) => execFileSync('git', ['-c', 'user.email=owner@example.test', '-c', 'user.name=Owner', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' });
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'lamp');

  const app = 'lamp-production', page = 'lamp-page-production', uploads = [];
  // The fake account keeps one script's state unless a name is registered: the page Worker gets its own.
  provider.state.addScript(page);
  const fetch = async (input, init = {}) => {
    const url = new URL(input), method = init.method ?? 'GET';
    const script = /\/workers\/scripts\/([^/?]+)$/.exec(url.pathname)?.[1];
    if (method === 'PUT' && script && url.searchParams.get('bindings_inherit') === 'strict') uploads.push({ script, ...JSON.parse(await init.body.get('metadata').text()) });
    if (method === 'DELETE' && script) uploads.push({ script, deleted: true });
    return provider.fetch(input, init);
  };
  const env = { CLOUDFLARE_ACCOUNT_ID: provider.accountId, CLOUDFLARE_API_TOKEN: provider.token, SESSION_SECRET: 's'.repeat(43) };
  const owner = command => main([command, '--declaration', 'deploy.json', '--environment', 'production'], env, { fetch, cwd: root });
  const imports = () => provider.state.writes.filter(item => item.path.endsWith('/import'));

  const deployed = await owner('deploy');
  assert.equal(deployed.worker, app);
  assert.deepEqual(uploads.map(item => item.script), [page, app, page], 'first install: page alone, app bound to it, page with the app\'s objects');
  const [, appUpload, pageUpload] = uploads, binding = (upload, name) => upload.bindings.find(item => item.name === name);
  assert.deepEqual(binding(appUpload, 'PUBLIC_PAGE_WORKER'), { type: 'service', name: 'PUBLIC_PAGE_WORKER', service: page });
  assert.deepEqual(binding(pageUpload, 'PAGES'), { type: 'durable_object_namespace', name: 'PAGES', class_name: 'PageCache', script_name: app });
  assert.equal(binding(pageUpload, 'SESSION_SECRET').type, 'secret_text');
  assert.equal(binding(pageUpload, 'DB').type, 'd1');

  const [{ db }] = provider.state.databases;
  const rows = table => db.prepare(`SELECT name, applied_at FROM ${table} ORDER BY id`).all();
  assert.deepEqual(rows('d1_migrations').map(row => row.name), ['0001_items.sql']);
  assert.deepEqual(rows(ledger).map(row => row.name), ['0001_import_settings.sql', '0002_import_items.sql']);
  assert.ok(rows(ledger).every(row => row.applied_at > rows('d1_migrations').at(-1).applied_at), 'owner rows come after the core rows');
  const record = JSON.parse(await readFile(join(root, '.rer/deploy/production.json'), 'utf8'));
  assert.equal(record.receipt.publicWorker.worker, page);

  uploads.length = 0;
  const before = imports().length;
  await owner('deploy');
  assert.deepEqual([uploads.length, imports().length], [0, before], 'a repeat uploads and imports nothing');

  await owner('remove');
  assert.deepEqual(uploads.map(item => item.script), [page, app]);
});
