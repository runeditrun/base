import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { D1 } from '../../container/adapters/d1.mjs';
import { createPortability } from '../../portability/index.mjs';
import { createErasure } from '../index.mjs';

const TABLES = 120, FILES = 1200, LIMIT = 1000;

// What a hosted Worker invocation admits: 1,000 calls to its database and
// buckets, a batch being one. Every call after that is refused.
function invocation(db, objects) {
  let calls = 0;
  const native = Symbol();
  const spend = () => { if (++calls > LIMIT) throw new Error('Too many API requests by single Worker invocation.'); };
  const wrap = statement => ({ [native]: statement, bind: (...values) => wrap(statement.bind(...values)),
    ...Object.fromEntries(['all', 'first', 'run', 'raw'].map(name => [name, async (...input) => { spend(); return statement[name](...input); }])) });
  return {
    calls: () => calls,
    db: { prepare: sql => wrap(db.prepare(sql)), batch: async list => { spend(); return db.batch(list.map(statement => statement[native])); } },
    files: {
      async delete(keys) { spend(); for (const key of [keys].flat()) objects.delete(key); },
      async head(key) { spend(); return objects.has(key) ? {} : null; },
    },
  };
}

/** An erasure over 120 tables and 1,200 files finishes inside the hosted call
 * limit, and one that cannot finish says why. */
export async function verifyErasureWithinHostedLimit() {
  const root = await mkdtemp(join(tmpdir(), 'rer-erasure-limit-')), db = new D1(join(root, 'tool.sqlite'));
  try {
    const schema = await Promise.all(['../../portability/schema/portability.sql', '../schema/erasure.sql'].map(path => readFile(new URL(path, import.meta.url), 'utf8')));
    schema.push('CREATE TABLE people(id TEXT PRIMARY KEY);', 'CREATE TABLE files(id TEXT PRIMARY KEY,person TEXT NOT NULL REFERENCES people(id),object TEXT NOT NULL);',
      'CREATE INDEX files_person ON files(person);', 'CREATE TABLE unkeyed(person TEXT NOT NULL REFERENCES people(id));',
      "INSERT INTO people VALUES('leaving'),('staying'),('unsettled');", "INSERT INTO unkeyed VALUES('leaving'),('staying'),('leaving');",
      `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<${FILES - 1}) INSERT INTO files SELECT 'f'||i,'leaving','object-'||i FROM n;`,
      "INSERT INTO files VALUES('kept','staying','object-kept');", 'CREATE TABLE history(id TEXT PRIMARY KEY);', "INSERT INTO history VALUES(NULL),('a'),('b'),('c');");
    const edges = [{ table: 'files', from: 'people', on: { person: 'id' }, blob: { bucket: 'FILES', keyColumn: 'object' } }, { table: 'unkeyed', from: 'people', on: { person: 'id' } }];
    for (let i = 0; i < TABLES - 3; i++) {
      // Every third table hangs off the one before it, so its rows are found and ordered through their parent.
      const parent = i % 3 === 2 ? `records_${i - 1}` : 'people', row = person => `('${person}-${i}','${parent === 'people' ? person : `${person}-${i - 1}`}')`;
      schema.push(`CREATE TABLE records_${i}(id TEXT PRIMARY KEY,parent TEXT NOT NULL REFERENCES ${parent}(id));`, `INSERT INTO records_${i} VALUES${['leaving', 'staying', 'unsettled'].map(row).join(',')};`);
      edges.push({ table: `records_${i}`, from: parent, ...(i % 10 === 0 ? { where: 'parent=?', params: ['id'] } : { on: { parent: 'id' } }) });
    }
    await db.exec(schema.join('\n'));
    const objects = new Set(['object-kept', ...Array.from({ length: FILES }, (_, i) => `object-${i}`)]);
    const spent = [];
    // One request or queue message of a tool: it opens the services, then does one thing.
    async function request(work) {
      const worker = invocation(db, objects);
      const portability = await createPortability({ db: worker.db, policy: { product: 'limit', excludeTables: ['rer_erasure_blobs', 'rer_erasure_guard', 'rer_erasure_scope'] } });
      try { return await work(createErasure({ db: worker.db, buckets: { FILES: worker.files }, portability, declarations: [{ entity: 'person', root: { table: 'people' }, edges, retain: [{ table: 'history', reason: 'kept' }] }] })); }
      finally { spent.push(worker.calls()); }
    }
    const count = async (person, table = 'files', column = 'person') => (await db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column}=?`).bind(person).first()).n;

    const preview = await request(erasure => erasure.preview('person', { id: 'leaving' }));
    assert.equal(preview.blobs, FILES);
    const { id } = await request(erasure => erasure.start('person', { id: 'leaving' }, { planHash: preview.planHash }));
    await request(erasure => erasure.commit(id));
    // Schema and row lookups no longer add up: whole phases fit with room to spare.
    assert.ok(Math.max(...spent) < 100, `calls per request: ${spent}`);
    assert.equal(await count('leaving'), 0);

    // More files than one invocation may check: each one records what it removed, and names the limit.
    let receipt = await request(erasure => erasure.receipt(id)), requests = 0;
    while (receipt.phase !== 'complete') {
      assert.ok(++requests <= 3, 'the erasure stopped advancing');
      await request(erasure => erasure.run(id)).catch(error => assert.deepEqual([error.code, error.status], ['erasure_invocation_limit', 503]));
      receipt = await request(erasure => erasure.receipt(id));
      if (receipt.phase !== 'complete') assert.ok(objects.size > 1, 'not complete while files remain');
    }
    assert.deepEqual([...objects], ['object-kept']);
    assert.deepEqual(receipt.deleted, preview.deleted);
    assert.equal(receipt.blobs.deleted, FILES);
    for (const [table, column] of [['people', 'id'], ['unkeyed', 'person'], ['records_0', 'parent']]) {
      assert.equal(await count('leaving', table, column), 0);
      assert.equal(await count('staying', table, column), 1);
    }

    // A kept row that goes missing refuses the step, even when another row was added in its place.
    await db.exec("CREATE TRIGGER swap AFTER DELETE ON records_0 BEGIN DELETE FROM history WHERE id='b'; INSERT INTO history VALUES('aa'); END;");
    const unsettled = await request(erasure => erasure.start('person', { id: 'unsettled' }));
    await assert.rejects(request(erasure => erasure.run(unsettled.id)), { code: 'retained_row_missing', status: 409 });
    assert.deepEqual((await db.prepare('SELECT id FROM history ORDER BY id').all()).results.map(row => row.id), [null, 'a', 'b', 'c']);
    await db.exec('DROP TRIGGER swap;');

    // A subject that keeps gaining rows: a bounded number of tries, then the reason, even past the deadline.
    await db.exec("CREATE TRIGGER regrow AFTER DELETE ON records_0 BEGIN INSERT INTO records_1 VALUES('again-'||hex(randomblob(8)),'unsettled'); END;");
    await assert.rejects(request(erasure => erasure.run(unsettled.id, { until: 0 })), { code: 'erasure_scope_unstable', status: 409 });
    assert.equal((await request(erasure => erasure.receipt(unsettled.id))).phase, 'deleting');
    assert.equal(await count('unsettled', 'people', 'id'), 1);
    await db.exec('DROP TRIGGER regrow;');
    assert.equal((await request(erasure => erasure.run(unsettled.id))).phase, 'complete');
    assert.equal(await count('unsettled', 'people', 'id'), 0);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
}
