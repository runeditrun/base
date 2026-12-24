import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deployProviderFixture } from './deploy-provider.mjs';

const added = `CREATE TABLE notes(id TEXT PRIMARY KEY, person TEXT REFERENCES people(id) ON DELETE CASCADE, body TEXT NOT NULL);
CREATE UNIQUE INDEX notes_body ON notes(body);
INSERT INTO notes SELECT id,id,'kept' FROM people;
ALTER TABLE people ADD COLUMN heard_at INTEGER;
CREATE INDEX people_heard ON people(heard_at) WHERE heard_at IS NOT NULL;`;

const grant = 'RER_BUSINESS_GRANT';

// The way back over a release that added migrations, the Business grant or both, by the public command.
export async function checkPutBackAdditions(t, output) {
 const start = additions => installed(t, output, additions);
 await keepsAdditions(start, output, [{ sql: added, grant }]);
 // The other cases of `kept` and `unproven` differ only in the SQL: run them by hand when that check changes.
 await refusesUnproven(start, output, [1, 4, 5].map(at => unproven[at]));
 await settlesActivations(start, output);
}

export async function installed(t, output, { sql, grant, code = '' }) {
 const { root, run, provider } = await deployProviderFixture(t, { d1: [{ binding: 'DB' }], r2: [], vars: { MAIL_PROVIDER: 'none' }, secrets: [{ binding: 'ALPHA', environment: 'ALPHA' }] });
 const { state } = provider, record = join(root, '.rer/deploy/production.json');
 state.healthOverride = () => {
  const vars = Object.fromEntries(state.version.resources.bindings.map(row => [row.name, row.text]));
  return Response.json({ ok: true, deployment: { sourceSha: vars.RER_DEPLOY_SOURCE, fingerprint: vars.RER_DEPLOY_FINGERPRINT, versionId: state.version.id } });
 };
 const commit = () => { for (const args of [['add', '.'], ['commit', '-qm', 'release']]) execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: root }); };
 const deploy = async (...args) => { output.length = 0; return run('--env-file', 'deploy.env', ...args); };
 await writeFile(join(root, 'deploy.env'), 'ALPHA=fixture-one\n', { mode: 0o600 });
 await writeFile(join(root, 'adapter.mjs'), (await readFile(join(root, 'adapter.mjs'), 'utf8')).replace('hooks:{}', "hooks:{},mailOffSignIn:'rer signin'"));
 await writeFile(join(root, 'migrations/core/0001_people.sql'), 'CREATE TABLE people(id TEXT PRIMARY KEY);');
 await writeFile(join(root, 'dist/server/index.js'), `export default {fetch(){ return new Response(${JSON.stringify(code)}) }}`);
 commit();
 assert.equal(await deploy(), 0, output.join(''));
 const first = state.version.id, { db } = state.databases[0];
 db.exec("INSERT INTO people VALUES('ada')");
 if (sql) await writeFile(join(root, 'migrations/core/0002_later.sql'), sql);
 if (grant) {
  const declaration = JSON.parse(await readFile(join(root, 'deploy.json')));
  declaration.secrets.push({ binding: grant, environment: grant, optional: true });
  await writeFile(join(root, 'deploy.json'), JSON.stringify(declaration));
  await writeFile(join(root, 'deploy.env'), `ALPHA=fixture-one\n${grant}=grant-1\n`, { mode: 0o600 });
 }
 await writeFile(join(root, 'dist/server/index.js'), 'export default {fetch(){ return new Response("second") }}');
 commit();
 assert.equal(await deploy(), 0, output.join(''));
 const rows = () => db.prepare('SELECT * FROM d1_migrations ORDER BY id').all(), activations = () => state.writes.filter(row => row.path.endsWith('/deployments')).length;
 const back = () => deploy('--put-back', first), read = async () => JSON.parse(await readFile(record));
 const refused = async pattern => {
  const before = await readFile(record), writes = state.writes.length;
  assert.equal(await back(), 1);
  assert.match(output.join(''), pattern);
  assert.deepEqual(await readFile(record), before);
  assert.equal(state.writes.length, writes);
 };
 return { root, provider, state, record, deploy, db, rows, activations, back, read, refused, first, second: state.version.id };
}

export const kept = [{ sql: added }, { grant }, { sql: added, grant }];
export async function keepsAdditions(installed, output, cases = kept) {
 for (const additions of cases) {
  const { state, deploy, rows, activations, back, read, first, second } = await installed(additions);
  const ledger = rows();
  assert.equal(await back(), 0, output.join(''));
  assert.deepEqual([state.version.id, activations(), rows()], [first, 1, ledger]);
  assert.equal((await read()).receipt.provider.deploymentId, state.deployments[0].id);
  assert.equal(state.version.resources.bindings.some(row => row.name === grant), false);
  // Once more changes nothing. Forward again uses the same database and ledger, and leaves its own way back.
  assert.equal(await back(), 0, output.join(''));
  assert.equal(activations(), 1);
  assert.equal(await deploy(), 0, output.join(''));
  assert.ok(![first, second].includes(state.version.id));
  assert.deepEqual(rows(), ledger);
  assert.deepEqual(state.secrets.filter(row => ['ALPHA', grant].includes(row.name)).map(row => row.value).sort(), ['fixture-one', ...(additions.grant ? ['grant-1'] : [])]);
  assert.equal(await back(), 0, output.join(''));
  assert.equal(state.version.id, first);
 }
}

// What is not proven stays refused, before any write.
export const unproven = [
 [{ sql: 'ALTER TABLE people RENAME COLUMN id TO key;' }, /put-back-migrations-changed[^]*0002_later\.sql/],
 [{ sql: "UPDATE people SET id='x';" }, /put-back-migrations-changed/],
 [{ sql: 'CREATE UNIQUE INDEX one ON people(id);' }, /refuse an earlier write/],
 [{ sql: 'CREATE TABLE notes(id TEXT REFERENCES people(id));' }, /hold back a delete/],
 [{ sql: added, code: "INSERT INTO people VALUES('b')" }, /writes people by column count/],
 [{ grant: 'OTHER_KEY' }, /put-back-settings-unverified/],
];
export async function refusesUnproven(installed, output, cases = unproven) {
 for (const [additions, pattern] of cases) await (await installed(additions)).refused(pattern);
}

export async function settlesActivations(installed, output) {
 const one = await installed({ sql: "ALTER TABLE people ADD COLUMN heard_at INTEGER;\nUPDATE people SET heard_at=1;", grant });
 const file = join(one.root, 'migrations/core/0002_later.sql'), text = await readFile(file);
 await one.refused(/put-back-migrations-changed/);
 const keep = sha256 => writeFile(join(one.root, 'migrations/put-back.json'), JSON.stringify({ version: 1, keeps: [{ migration: '0002_later.sql', sha256, reason: 'The first release never reads heard_at.', reviewed: true }] }));
 await keep('0'.repeat(64));
 await one.refused(/put-back-migrations-changed/);
 await keep(createHash('sha256').update(text).digest('hex'));
 one.db.exec("INSERT INTO d1_migrations(name,sha256,state) VALUES('0003_other.sql','a','applied')");
 await one.refused(/changed-or-uncertain-migration-history/);
 one.db.exec("DELETE FROM d1_migrations WHERE name='0003_other.sql'");
 // Cloudflare's own refusal is final for this run and leaves nothing unfinished. rer never forces it.
 one.provider.fail('POST', /\/deployments$/, { status: 400, errors: [{ code: 10220, message: 'The following secrets have changed: RER_BUSINESS_GRANT' }] });
 const kept = await one.read();
 assert.equal(await one.back(), 1);
 assert.match(output.join(''), /10220[^]*does not force it/);
 assert.deepEqual(await one.read(), kept);
 // The activation lands but nothing confirms it: the next run records it without another.
 one.provider.fail('POST', /\/deployments$/, { status: 502, afterApply: true, unreadable: true });
 assert.equal(await one.back(), 1);
 assert.equal((await one.read()).pendingPutBack.activating, true);
 assert.equal(await one.back(), 0, output.join(''));
 assert.deepEqual([one.state.version.id, one.activations()], [one.first, 1]);

 // The first version activated in Cloudflare itself, from the record an earlier rer left: no link for the grant's upload.
 const two = await installed({ sql: added, grant });
 const older = await two.read();
 delete older.receipt.settingsInheritance;
 await writeFile(two.record, JSON.stringify(older));
 const activate = id => two.state.deployments.unshift({ id: crypto.randomUUID(), versions: [{ version_id: id, percentage: 100 }] });
 const outside = [...two.state.deployments];
 two.state.version = two.state.versions.find(row => row.id === two.first);
 activate(crypto.randomUUID()); activate(two.first);
 await two.refused(/put-back-serving-deployment-changed/);
 two.state.deployments.splice(0, two.state.deployments.length, ...outside);
 activate(two.first);
 await rm(join(two.root, 'migrations/core/0002_later.sql'));
 await two.refused(/does not hold the 0002_later\.sql/);
 await writeFile(join(two.root, 'migrations/core/0002_later.sql'), added);
 const writes = two.state.writes.length, ledger = two.rows();
 assert.equal(await two.back(), 0, output.join(''));
 assert.equal(await two.back(), 0, output.join(''));
 assert.equal(two.state.writes.length, writes);
 assert.equal((await two.read()).receipt.provider.deploymentId, two.state.deployments[0].id);
 assert.equal(await two.deploy(), 0, output.join(''));
 assert.deepEqual(two.rows(), ledger);
}
