import assert from 'node:assert/strict';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from '../../container/adapters/d1-sqlite.mjs';
import { D1 } from '../../container/adapters/d1.mjs';
import { installationKeyId } from '../../dependencies/sealing.mjs';
import { openInstallationValue, sealInstallationValue } from '../../dependencies/installation-seals/index.mjs';
import { createPortability } from '../../portability/index.mjs';
import { importArchive } from '../../portability/files.mjs';
import { bundle, stage } from '../../portability/tests/regression-helpers.mjs';
import { reopenInstallationKey } from '../../../cli/deploy-installation-key.mjs';
import { savedSecrets } from '../../../cli/deploy-secrets.mjs';
import { destinationPolicy, nativeReads } from './installation-rotation-archive.mjs';

const schema = name => readFile(new URL(name, import.meta.url), 'utf8');
export async function installationSchema(sqlite) {
 for (const file of ['dependencies','keys-sealed']) sqlite.exec(await schema(`../../dependencies/schema/${file}.sql`));
 sqlite.exec('CREATE TABLE enrollments(person TEXT PRIMARY KEY,sealed TEXT NOT NULL,used_step INTEGER NOT NULL)');
 sqlite.exec(await schema('../../portability/schema/portability.sql'));
}

const included = {product:'fixture',replaceableTables:['enrollments']};
const excluded = {product:'fixture',excludeTables:['enrollments']};

/** Portability's public doors across an installation-key rotation, then the
 * documented reopen through the deploy controller. The installation (`snapshot`)
 * has rotated old -> next; `before-rotation.sqlite` is its copy from before. */
export async function sealedPortability(t, {root, state, owner, declaration, store, people, old, next, snapshot, interruptedArchive, setFault, drops}) {
 const opened = [];
 const close = () => Promise.all(opened.splice(0).map(db => db.close()));
 t.after(close);
 const d1 = async path => { const db = new D1(path); opened.push(db); return db; };
 const declaredIncluded = destinationPolicy(declaration);
 const declaredExcluded = destinationPolicy(declaration, excluded);
 const service = (db, policy) => createPortability({db, policy});
 const restore = async (db, policy, archive) => {
  const portability = await service(db, policy), id = await stage(portability, archive);
  return {id, imports:portability.imports, status: await portability.imports.finalize(id, {archiveHash:archive.closing.archiveHash})};
 };
 const fresh = async (name, prepare = () => {}) => {
  const path = join(root, name), sqlite = new DatabaseSync(path);
  await installationSchema(sqlite); await prepare(sqlite); sqlite.close();
  return d1(path);
 };
 const opens = async (keys, row) => await openInstallationValue(keys, store.domain, row.person, row.sealed) === 'fixture-' + row.person;
 const rows = async db => (await db.prepare('SELECT person,sealed,used_step FROM enrollments ORDER BY person').all()).results;
 const [oldKid, nextKid] = [await installationKeyId(old), await installationKeyId(next)];

 // The provider fixture's connection to the same file stays open and idle.
 const before = await d1(join(root, 'before-rotation.sqlite')), live = await d1(snapshot);
 const archives = {
  before: await bundle(await service(before, included)), beforeExcluded: await bundle(await service(before, excluded)),
  after: await bundle(await service(live, included)), afterExcluded: await bundle(await service(live, excluded)),
 };
 // Rotation leaves the archive schema identity alone; its fences never travel.
 assert.equal(archives.after.manifest.schema, archives.before.manifest.schema);
 assert.ok(!archives.after.manifest.schemaObjects.some(object => object.name.startsWith('rer_seal$')));

 // After rotation -> a fresh installation given the current key, as a move copies custody.
 const moved = await fresh('moved.sqlite');
 const movedRestore = await restore(moved, included, archives.after);
 assert.equal(movedRestore.status.phase, 'complete');
 const freshReopen = [{table:store.table,column:store.column,verifiedKeyId:null,rows:people.length,untagged:0,keyIds:{[nextKid]:people.length}}];
 assert.deepEqual(movedRestore.status.installationKeyReopen, freshReopen);
 assert.deepEqual(await nativeReads(moved, people, store, next), {opened:people.length,untagged:0});
 const different = await fresh('different-key.sqlite');
 const independentlyGenerated = randomBytes(32).toString('hex');
 assert.deepEqual((await restore(different, declaredIncluded, archives.after)).status.installationKeyReopen, freshReopen);
 assert.deepEqual(await nativeReads(different, people, store, independentlyGenerated), {opened:0,untagged:0});
 t.diagnostic(`Fresh single-era restores: same key opens=${people.length}, different key opens=0, each receipt reports ${people.length} unverified rows`);

 // This snapshot predates both the rotation registry and any source seal declaration.
 const legacy = await fresh('legacy.sqlite');
 const legacyRestore = await restore(legacy, declaredIncluded, archives.before);
 assert.deepEqual(legacyRestore.status.installationKeyReopen, [{...freshReopen[0],untagged:people.length,keyIds:{}}]);
 assert.deepEqual(await nativeReads(legacy, people, store, old), {opened:people.length,untagged:people.length});

 const unknown = await fresh('unknown-inventory.sqlite');
 const unknownRestore = await restore(unknown, included, archives.before);
 assert.equal(unknownRestore.status.installationKeyInventoryUnknown, true);
 assert.equal(unknownRestore.status.installationKeyReopen, undefined);
 assert.deepEqual(await nativeReads(unknown, people, store, old), {opened:people.length,untagged:people.length});
 assert.deepEqual(await nativeReads(unknown, people, store, next), {opened:0,untagged:people.length});
 t.diagnostic(`Legacy archive on fresh destinations: declared inventory reports ${people.length} untagged; undeclared inventory reports unknown, A opens=${people.length}, B opens=0`);

 // A genuine trigger under the fence's name, with another body, remains schema drift.
 const forged = await fresh('forged.sqlite', sqlite => sqlite.exec(`CREATE TRIGGER "rer_seal$enrollments$sealed$0" BEFORE INSERT ON enrollments BEGIN SELECT 1; END`));
 await assert.rejects(restore(forged, included, archives.after), /schema_mismatch/);

 // A declared store excluded from archives: the destination's own factors stay as they are.
 const own = await fresh('own-factors.sqlite', async sqlite => {
  for (const person of people.slice(0, 2)) sqlite.prepare('INSERT INTO enrollments VALUES(?,?,5)').run(person, await sealInstallationValue({INSTALLATION_KEY:next}, store.domain, person, 'fixture-' + person));
 });
 const ownRestore = await restore(own, declaredExcluded, archives.afterExcluded);
 assert.equal(ownRestore.status.phase, 'complete');
 assert.equal(ownRestore.status.installationKeyReopen, undefined);
 const ownRows = await rows(own);
 assert.deepEqual(ownRows.map(row => row.person), people.slice(0,2));
 for (const row of ownRows) assert.ok(row.used_step === 5 && await opens({INSTALLATION_KEY:next}, row));
 const excludedRestore = await restore(live, declaredExcluded, archives.beforeExcluded);
 assert.equal(excludedRestore.status.phase, 'complete');
 assert.equal(excludedRestore.status.installationKeyReopen, undefined);
 assert.deepEqual(await nativeReads(live, people, store, next), {opened:people.length,untagged:0});
 t.diagnostic(`Excluded store: fresh B opens=${ownRows.length} local factors at used_step=5, registered B opens=${people.length} local factors at used_step=17, affected columns=0`);

 // A previously verified B destination can distinguish the current-key group.
 const sameRegistered = await restore(live, declaredIncluded, archives.after);
 assert.equal(sameRegistered.status.installationKeyReopen, undefined);
 const registeredPath = join(root, 'registered-b.sqlite');
 state.databases[0].db.prepare('VACUUM INTO ?').run(registeredPath);
 const registered = await d1(registeredPath);
 const mixed = await importArchive(await service(registered, declaredIncluded), interruptedArchive, []);
 const currentReads = await nativeReads(registered, people, store, next);
 assert.ok(currentReads.untagged > 0 && currentReads.opened > 0);
 assert.equal(currentReads.opened + currentReads.untagged, people.length);
 assert.deepEqual(mixed.installationKeyReopen, [{table:store.table,column:store.column,verifiedKeyId:nextKid,
  rows:currentReads.untagged,untagged:currentReads.untagged,keyIds:{}}]);
 t.diagnostic(`Mixed archive on verified B: B opens=${currentReads.opened}, reported rows needing custody=${currentReads.untagged}`);

 // Before rotation -> the rotated installation: rows are kept and named, not opened.
 const crossed = await restore(live, declaredIncluded, archives.before);
 const reopen = [{table:'enrollments',column:'sealed',verifiedKeyId:nextKid,rows:people.length,untagged:people.length,keyIds:{}}];
 assert.equal(crossed.status.phase, 'complete');
 assert.deepEqual(crossed.status.installationKeyReopen, reopen);
 // A lost finalize acknowledgement reads back the same outcome.
 assert.deepEqual((await crossed.imports.status(crossed.id)).installationKeyReopen, reopen);
 assert.deepEqual((await crossed.imports.finalize(crossed.id, {archiveHash:archives.before.closing.archiveHash})).installationKeyReopen, reopen);
 assert.equal((await live.prepare('SELECT verified_kid FROM rer_installation_sealed_columns').first()).verified_kid, null);
 for (const row of await rows(live)) {
  assert.equal(row.used_step, 17);
  await assert.rejects(openInstallationValue({INSTALLATION_KEY:next}, store.domain, row.person, row.sealed));
  assert.ok(await opens({INSTALLATION_KEY:old}, row));
 }
 // The destination's current fences still refuse retired-key writes after restore.
 t.diagnostic(`Legacy archive on verified B: A opens=${people.length}, B opens=0, receipt rows=${reopen[0].rows}, status matches replay=true`);
 const retired = await sealInstallationValue({INSTALLATION_KEY:old}, store.domain, people[0], 'fixture');
 await assert.rejects(live.prepare('UPDATE enrollments SET sealed=? WHERE person=?').bind(retired, people[0]).run(), /installation-seal-write-refused/);

 // The documented recovery, interrupted once after a committed page, then repeated.
 await close();
 const sqlite = state.databases[0].db;
 const reopenOld = () => reopenInstallationKey({root, environment:'production', declaration, env:{}, owner, kid:oldKid, report(){}, addSecrets(){}});
 const dropped = drops();
 setFault('lost-reply');
 await assert.rejects(reopenOld(), /rekey-failed/);
 setFault(undefined);
 assert.equal(drops(), dropped);
 assert.equal((await savedSecrets(root, 'production')).INSTALLATION_KEY_PREVIOUS, old);
 const read = () => sqlite.prepare('SELECT person,sealed,used_step FROM enrollments ORDER BY person').all();
 for (const row of read()) assert.ok(await opens({INSTALLATION_KEY:next, INSTALLATION_KEY_PREVIOUS:old}, row));
 await reopenOld();
 assert.equal(drops(), dropped + 1);
 for (const row of read()) assert.ok(row.used_step === 17 && await opens({INSTALLATION_KEY:next}, row));
 assert.equal(sqlite.prepare('SELECT verified_kid FROM rer_installation_sealed_columns').get().verified_kid, nextKid);
}
