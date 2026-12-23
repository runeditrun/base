import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPackage } from '../scripts/rer-package.mjs';
import { D1 } from '../modules/container/adapters/d1.mjs';
import { ArchiveVerifier } from '../modules/portability/format.mjs';
import { checkLegacyRecovery } from './fixtures/legacy-restore.mjs';
import { portabilityFixture } from './fixtures/portability.mjs';

const base = resolve(import.meta.dirname, '..');
let directory, pkg;
before(async () => {
 directory = await mkdtemp(join(await realpath(tmpdir()), 'rer-restore-package-'));
 const tarball = await buildPackage(base, directory);
 execFileSync('tar', ['-xzf', tarball, '-C', directory]);
 pkg = join(directory, 'package');
});
after(async () => {
 if (directory) await rm(directory, { recursive: true, force: true });
});

async function installedSeed(t, core, adapterPolicy = "policy: { product: 'synthetic/restore' }") {
 const seed = await portabilityFixture(t, { generated: false, entry: join(pkg, 'global/rer.mjs') });
 await rm(join(seed.root, 'scripts/rer.mjs'));
 const adapter = join(seed.root, 'scripts/installer/local.mjs');
 await writeFile(adapter, (await readFile(adapter, 'utf8'))
  .replace("'../base-cli/cli/portability.mjs'", JSON.stringify(pathToFileURL(join(pkg, 'cli/portability.mjs')).href))
  .replace('policy: portabilityPolicy', adapterPolicy));
 const migrations = join(seed.root, 'migrations/core');
 for (const file of await readdir(migrations)) await rm(join(migrations, file));
 for (const [name, sql] of core) await writeFile(join(migrations, name), sql);
 return { ...seed, migrations, state: join(seed.root, '.wrangler/state') };
}

const recordsFile = ['020_records.sql', 'CREATE TABLE restore_records (id TEXT PRIMARY KEY);'];
const retainedRow = { id: 'synthetic-retained-record' };
const insert = `INSERT INTO restore_records VALUES ('${retainedRow.id}');`;
const records = async seed => (await seed.data('SELECT id FROM restore_records'))[0].results;
const restore = ['import', '--input', 'exports/backup.rer', '--non-interactive'];
const policy = { product: 'synthetic/restore' };

function nativeHistory(files) {
 return `CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  ${files.map(([name, sql]) => `${sql}\nINSERT INTO d1_migrations(name) VALUES('${name}');`).join('\n')}`;
}

async function writeHistoryVariant(seed, bytes, file, migrations) {
 const [manifest, ...parts] = bytes.trimEnd().split('\n').map(JSON.parse);
 const closing = parts.pop();
 manifest.migrations = migrations;
 const verifier = new ArchiveVerifier(manifest);
 for (const part of parts) verifier.add(part);
 closing.archiveHash = verifier.digest();
 await writeFile(join(seed.root, file), [manifest, ...parts, closing].map(record => JSON.stringify(record)).join('\n') + '\n', { mode: 0o600 });
}

// The seed's own export script finds a deployment by its name alone. Without --environment the
// command must hand it the one this checkout recorded, and never guess between several.
async function exportsRecordedDeployment(seed, archives) {
 const at = path => join(seed.root, path), adapter = at('scripts/installer/local.mjs');
 const record = (name, archive) => writeFile(at(`.rer/deploy/${name}.json`), JSON.stringify({ kind: 'rer-deploy-owner-state', environment: name, receipt: { origin: `https://${name}.example.test` }, archive }), { mode: 0o600 });
 await writeFile(at('scripts/export-hosted.mjs'), `import { copyFileSync, readFileSync } from 'node:fs';
const flag = name => process.argv[process.argv.indexOf(name) + 1];
copyFileSync(JSON.parse(readFileSync('.rer/deploy/' + flag('--environment') + '.json')).archive, flag('--out'));
`);
 await writeFile(adapter, `${await readFile(adapter, 'utf8')}\ncommandAdapter.portability.hostedExport = ['node', 'scripts/export-hosted.mjs'];\n`);
 await mkdir(at('.rer/deploy'), { recursive: true });
 for (const [name, archive] of Object.entries(archives)) await record(name, archive);
 const remote = ['export', '--target', 'remote', '--output', 'exports/backup.rer'];
 assert.match((await seed.text([...remote, '--origin', 'https://other.example.test'], 4)).stderr, /is not the live deployment/);
 await seed.text(remote);
 await record('staging', 'exports/absent.rer');
 assert.match((await seed.text([...remote.slice(0, -1), 'exports/guessed.rer'], 3)).stderr, /--environment: live, staging/);
 assert.match((await seed.text([...remote.slice(0, -1), 'exports/guessed.rer', '--environment', 'lvie'], 4)).stderr, /no deploy record for lvie/);
}

async function restoreOverHTTP(t, seed, file, files) {
 const load = path => import(pathToFileURL(join(pkg, path)).href);
 const [{ createPortabilityHandler }, { generateMigrationEvidence }, { workerMigrations }] = await Promise.all([
  load('modules/portability/index.mjs'), load('cli/portability-evidence.mjs'), load('modules/portability/worker-history.mjs'),
 ]);
 const db = new D1(join(seed.root, 'worker-restore.sqlite'));
 try {
  await db.exec(await readFile(join(pkg, 'modules/portability/schema/portability.sql'), 'utf8'));
  await db.exec(nativeHistory(files));
  const evidence = await generateMigrationEvidence(seed.root), origin = 'https://restore.test';
  const handler = await createPortabilityHandler({ db, policy, appOrigin: origin, authorize: () => 'owner',
   migrations: () => workerMigrations(db, policy, evidence) });
  const { main } = await load('modules/portability/cli.mjs');
  const session = join(seed.root, 'fixture-session');
  await writeFile(session, 'fixture=synthetic', { mode: 0o600 });
  const args = ['import', '--origin', origin, '--session-file', session, '--from', file];
  let requests = 0;
  const edge = t.mock.method(globalThis, 'fetch', async (url, init) => {
   requests++;
   const res = await handler(new Request(url, init));
   assert.equal(res.status, url.endsWith('/imports') ? 201 : 200);
   return res;
  });
  try {
   await assert.rejects(main(args), { code: 'confirmation_required' });
   await assert.rejects(main([...args, '--resume', 'fixture-job']), { code: 'confirmation_required' });
   assert.equal(requests, 0);
   await main([...args, '--yes']);
  } finally { edge.mock.restore(); }
  assert.deepEqual((await db.prepare('SELECT id FROM restore_records').all()).results, [retainedRow]);
 } finally { await db.close(); }
}

test('the installed CLI restores a hosted deployment history into a newer Wrangler checkout', { timeout: 600_000 }, async t => {
 const auxiliary = ['0040_auxiliary.sql', 'CREATE TABLE auxiliary (id TEXT PRIMARY KEY);'];
 const historical = ['0060_historical.sql', 'CREATE TABLE historical (id TEXT PRIMARY KEY);'];
 const core = [auxiliary, historical, recordsFile];
 const seed = await installedSeed(t, core);
 // The hosted export fixture has a plain Wrangler ledger and a hashed legacy
 // deployment ledger alongside it. Its manifest carries filenames sorted by
 // that legacy ledger, without a migrationLedger origin or owner entries.
 const ordered = [recordsFile, auxiliary, historical];
 await seed.data(`CREATE TABLE _rer_deploy_migrations(name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, state TEXT NOT NULL);
  ${nativeHistory(ordered)}
  ${ordered.map(([name, sql]) => `INSERT INTO _rer_deploy_migrations VALUES('${name}','${createHash('sha256').update(sql).digest('hex')}','applied');`).join('\n')}
  ${insert}`);
 await seed.text(['export', '--output', 'exports/live-source.rer']);
 await exportsRecordedDeployment(seed, { live: 'exports/live-source.rer' });
 const bytes = await readFile(join(seed.root, 'exports/backup.rer'), 'utf8');
 const manifest = JSON.parse(bytes.split('\n', 1)[0]);
 assert.equal(manifest.migrationLedger, undefined);
 assert.deepEqual(manifest.migrations, core.map(([name]) => name));
 await rename(seed.state, seed.state + '-source');
 const additive = ['9999_additive.sql', 'CREATE TABLE later (id TEXT PRIMARY KEY);'];
 await writeFile(join(seed.migrations, additive[0]), additive[1]);
 await seed.text(restore);
 assert.deepEqual(await records(seed), [retainedRow]);
 assert.deepEqual((await seed.data('SELECT name FROM d1_migrations ORDER BY id'))[0].results.map(row => row.name),
  [...ordered, additive].map(([name]) => name));
 assert.equal((await seed.data('SELECT count(*) AS n FROM later'))[0].results[0].n, 0);
 // An upgraded source can have applied a newly added lower-numbered file
 // after existing ones. A complete prefix retains that source chronology.
 const prior = 'exports/older-order.rer';
 await writeHistoryVariant(seed, bytes, prior, [recordsFile[0], historical[0], auxiliary[0]]);
 await restoreOverHTTP(t, seed, join(seed.root, prior), [...ordered, additive]);

 await rename(seed.state, seed.state + '-restored');
 const interior = ['030_interior.sql', 'CREATE TABLE interior (id TEXT PRIMARY KEY);'];
 await writeFile(join(seed.migrations, interior[0]), interior[1]);
 const current = [recordsFile, interior, auxiliary, historical, additive];
 await seed.text(['import', '--input', prior, '--yes', '--non-interactive']);
 assert.deepEqual(await records(seed), [retainedRow]);
 assert.deepEqual((await seed.data('SELECT name FROM d1_migrations ORDER BY id'))[0].results.map(row => row.name), current.map(([name]) => name));
 assert.equal((await seed.data('SELECT count(*) AS n FROM interior'))[0].results[0].n, 0);

 await rename(seed.state, seed.state + '-interior');
 await seed.data(nativeHistory(current));
 const rejectedHistories = [
  { names: [auxiliary[0], historical[0]], refusal: /schema_mismatch:migration_history:020_records\.sql/ },
  { names: [...manifest.migrations, '9997_unavailable.sql'], refusal: /migration_ledger:unknown/ },
  { names: [...manifest.migrations, auxiliary[0]], refusal: /manifest_inventory|migration_ledger:ambiguous/ },
 ];
 for (const [i, { names, refusal }] of rejectedHistories.entries()) {
  const file = `exports/history-${i}.rer`;
  await writeHistoryVariant(seed, bytes, file, names);
  assert.match((await seed.text(['import', '--input', file, '--yes', '--non-interactive'], 4)).stderr, refusal);
 }
 assert.deepEqual(await records(seed), []);
 assert.equal((await seed.data("SELECT count(*) AS n FROM rer_portability_jobs WHERE kind='import'"))[0].results[0].n, 0);

 await rename(seed.state, seed.state + '-refused');
 const backfill = ['025_backfill.sql', "INSERT INTO restore_records SELECT 'copied' FROM restore_records WHERE id='synthetic-retained-record';"];
 await writeFile(join(seed.migrations, backfill[0]), backfill[1]);
 await seed.data(nativeHistory([recordsFile, backfill, ...current.slice(1)]));
 assert.match((await seed.text(restore, 4)).stderr, /schema_mismatch:migration_history:025_backfill\.sql/);
 assert.deepEqual(await records(seed), []);
 assert.equal((await seed.data("SELECT count(*) AS n FROM rer_portability_jobs WHERE kind='import'"))[0].results[0].n, 0);
});

test('the installed CLI recovers an acknowledged v1 archive and imports its v2 backup with an unchecked process inspection', { timeout: 360_000 }, async t => {
 const members = ['030_members.sql', 'CREATE TABLE members(id TEXT PRIMARY KEY, role TEXT NOT NULL);'];
 const seed = await installedSeed(t, [recordsFile, members], "policyModule: 'fixture-policy.mjs'");
 await writeFile(join(seed.root, 'fixture-policy.mjs'), `export default {
  product: 'synthetic/restore',
  importSafety: { members: { role: ['member'] } },
  importRow(_table, row) { return { ...row, role: 'member' }; },
 };`);
 await checkLegacyRecovery(seed, 'exports/backup.rer');
 const membersAfterRestore = async () => (await seed.data('SELECT id,role FROM members ORDER BY id'))[0].results;
 const expectedMembers = [{ id: 'a', role: 'member' }, { id: 'b', role: 'member' }];
 assert.deepEqual(await membersAfterRestore(), expectedMembers);
 assert.deepEqual(await records(seed), [retainedRow]);
 await rename(seed.state, seed.state + '-recovered');

 const held = join(seed.root, 'held-inspection.log');
 const result = await seed.text(restore, 0, {
  preload: 'held-inspection.mjs',
  env: { RER_TEST_HELD_INSPECTION: held },
 });
 assert.match(await readFile(held, 'utf8'), /^\d+ SIGKILL$/m);
 assert.match(result.stdout + result.stderr, /process inspection did not answer/i);
 assert.deepEqual(await membersAfterRestore(), expectedMembers);
 assert.deepEqual(await records(seed), [retainedRow]);
});
