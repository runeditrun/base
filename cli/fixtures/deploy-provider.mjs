import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { main } from '../main.mjs';
import { ownerProvider } from '../../modules/deploy-kit/tests/owner-provider.mjs';

export async function deployProviderFixture(t, declaration = {}) {
 const root = await realpath(await mkdtemp(join(tmpdir(), 'rer-remove-')));
 const provider = ownerProvider({ creationDates: true });
 const saved = { ...process.env };
 t.after(async () => { provider.close(); for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); });
 Object.assign(process.env, { CI: 'true', CLOUDFLARE_ACCOUNT_ID: provider.accountId, CLOUDFLARE_API_TOKEN: provider.token });
 t.mock.method(globalThis, 'fetch', provider.fetch);
 for (const path of ['dist/server', 'dist/client', 'migrations/core']) await mkdir(join(root, path), { recursive: true });
 await writeFile(join(root, 'dist/server/wrangler.json'), JSON.stringify({ main: 'index.js', no_bundle: true, rules: [{ type: 'ESModule', globs: ['**/*.js', '**/*.mjs'] }] }));
 await writeFile(join(root, 'dist/server/index.js'), 'export default {fetch(){}}');
 await writeFile(join(root, 'dist/client/index.html'), 'app');
 await writeFile(join(root, 'deploy.json'), JSON.stringify({ version: 1, project: 'tests/fixture', compatibilityDate: '2026-09-08', r2: [{ binding: 'FILES' }], ...declaration }));
 await writeFile(join(root, '.node-version'), process.versions.node + '\n');
 await writeFile(join(root, 'package.json'), JSON.stringify({version:'1.4.2',engines:{node:process.versions.node},packageManager:'pnpm@10.12.4'}));
 await writeFile(join(root, '.gitignore'), 'dist/\n.rer/\n.seed/\n.dev.vars\ndeploy.env\n');
 await writeFile(join(root, 'adapter.mjs'), `import {ownerDeploy} from ${JSON.stringify(new URL('../deploy.mjs', import.meta.url).href)};
 const lifecycle = {run:async()=>{},settings:{},hooks:{}};
 export const commandAdapter = {...lifecycle,deploy:ownerDeploy('deploy.json',lifecycle)};`);
 await writeFile(join(root, 'OPERATIONS.json'), JSON.stringify({version:2,project:'tests/fixture',runtime:{requirements:[]},requiredEnvironment:[],seedContract:{version:1,profile:'first-party',adapter:'adapter.mjs'},commands:{deploy:{argv:['node','adapter.mjs'],inputs:['adapter.mjs','deploy.json'],effects:'Deploy or remove the fixture in the fake Cloudflare account.'}}}));
 const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' });
 git('init', '-q'); git('add', '.'); git('commit', '-qm', 'fixture');
 const run = (...flags) => main(['deploy', '--cwd', root, '--json', ...flags]);
 return {root, provider, run};
}

// What Cloudflare writes for a D1 export: each table with its rows, then the indexes and triggers.
function dump(db) {
 const quoted = name => `"${name.replaceAll('"', '""')}"`, objects = db.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite~_%' ESCAPE '~' ORDER BY type<>'table',rowid").all();
 return ['PRAGMA defer_foreign_keys=TRUE', ...objects.flatMap(({ type, name, sql }) => {
  if (type !== 'table') return [sql];
  const columns = db.prepare(`PRAGMA table_info(${quoted(name)})`).all().map(column => `quote(${quoted(column.name)})`);
  return [sql, ...db.prepare(`SELECT ${columns.join("||','||")} AS row FROM ${quoted(name)}`).all().map(({ row }) => `INSERT INTO ${quoted(name)} VALUES(${row})`)];
 })].join(';\n') + ';\n';
}

/** The fake account behind a real local address, for the Wrangler a command starts. `door.refuse` and `door.cut` spoil the export. */
export async function cloudflareDoor(t, provider) {
 const door = { refuse: false, cut: false };
 const answer = async (url, init) => {
  const { pathname } = url, ok = result => Response.json({ success: true, errors: [], messages: [], result });
  const [, wanted, exporting] = /\/d1\/database\/([^/]+)(\/export)?$/.exec(pathname) ?? [], row = provider.state.databases.find(item => [item.uuid, item.name].includes(wanted));
  if (pathname === '/export.sql') { const sql = dump(provider.state.databases[0].db); return new Response(door.cut ? sql.split(';\n').filter(line => !line.startsWith('INSERT INTO "oa_operators"')).join(';\n') : sql); }
  if (row && exporting) return door.refuse ? Response.json({ success: false, errors: [{ code: 7500, message: 'the database is overloaded' }] }, { status: 400 })
   : ok({ success: true, type: 'export', status: 'complete', at_bookmark: 'bookmark', messages: [], result: { filename: 'export.sql', signed_url: `${door.origin}/export.sql?signature=private-download` } });
  if (row && init.method === 'GET') return ok({ uuid: row.uuid, name: row.name, file_size: 8192 });
  return provider.fetch(`https://api.cloudflare.com${pathname}${url.search}`, { ...init, headers: { ...init.headers, Authorization: init.headers?.Authorization ?? init.headers?.authorization } });
 };
 const server = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const answered = await answer(new URL(request.url, door.origin), { method: request.method, headers: request.headers, ...(chunks.length ? { body: Buffer.concat(chunks).toString() } : {}) })
   .catch(error => new Response(error.message, { status: 500 }));
  response.writeHead(answered.status, { 'content-type': answered.headers.get('content-type') ?? 'text/plain' }).end(Buffer.from(await answered.arrayBuffer()));
 });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
 door.origin = `http://127.0.0.1:${server.address().port}`;
 process.env.CLOUDFLARE_API_BASE_URL = `${door.origin}/client/v4`;
 t.mock.method(globalThis, 'fetch', (input, init = {}) => new URL(input).origin === door.origin ? answer(new URL(input), { method: 'GET', ...init }) : provider.fetch(input, init));
 return door;
}

