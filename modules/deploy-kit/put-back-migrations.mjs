import { join } from 'node:path';
import { dataStatement, schemaChange } from '../portability/migration-statements.mjs';
import { splitStatements } from '../portability/sql-text.mjs';
import { regularBytes } from './artifact.mjs';
import { migrationDirectory } from './migration-directory.mjs';
import { readLedger } from './migration-ledger.mjs';
import { query, readMigrationRewrites } from './migrations.mjs';
import { sqlTokens } from './sql-tokens.mjs';
import { assert, hash, stable } from './validation.mjs';

/* A put-back keeps the database as it is: the replaced version's migrations and their ledger rows stay.
 * That is safe only when the earlier Worker works on the newer schema. A migration proves it by what it
 * is (`additive`), or by a review of its exact bytes. Anything else stays refused, before any write. */

// Reviewed releases that shipped without a migrations/put-back.json of their own, by exact file bytes.
const reviewedReleases = [
  // HappyToHelp 0.4.126 back to 0.4.125: RELEASE.md "Returning to 0.4.125", and both built Workers run over one store.
  {migration:'381_outside_heard.sql', sha256:'a3dcade540d23ef7d382fe9cd2f0e45eeb3b31012b760af622c8aea02cc90027'},
  {migration:'384_desk_yes_ends.sql', sha256:'15dcb5d6f379eced93d8c2c15efa6d4056b54a3049d01e356c7d9d9753ce2aec'},
];

const refuse = (code, detail) => Object.assign(new Error(code), {detail});
const changed = detail => refuse('put-back-migrations-changed', detail);
const ledgerOf = ({binding, ledger}) => stable([binding, ledger ?? null]);

/** Migrations the current receipt records beyond the prior one's, by database. Every earlier file must
 * still be recorded with the same bytes. Owner ledgers keep no hashes, so they must be unchanged. */
export function addedMigrations(prior, current) {
  const before = new Map(prior.map(row => [ledgerOf(row), row]));
  assert(before.size === prior.length && prior.length === current.length && current.every(row => before.has(ledgerOf(row))), 'put-back-migrations-changed');
  return current.flatMap(({binding, ledger, history}) => {
    const old = before.get(ledgerOf({binding, ledger})).history, now = new Map(history.map(row => [row.name, row.sha256]));
    if (!old.every(row => now.has(row.name) && now.get(row.name) === row.sha256)) throw changed('An earlier migration is missing or changed in the newer history.');
    const names = new Set(old.map(row => row.name)), added = history.filter(row => !names.has(row.name));
    if (!added.length) return [];
    if (ledger !== undefined) throw changed(`The newer version added files to the owner migration ledger ${ledger}, whose rows hold no file hash.`);
    return [{binding, history, added}];
  });
}

/** migrations/put-back.json: { version: 1, keeps: [{ migration, sha256, reason, reviewed: true }] }. Each entry
 * says that Workers from before that exact file keep working on a database that has it. */
async function reviewedKeeps(product) {
  const text = await regularBytes(join(product,'migrations/put-back.json'),1024*1024).then(String,error => { if (error.code === 'ENOENT') return undefined; throw error; });
  if (text === undefined) return [];
  let file; try { file = JSON.parse(text); } catch { throw new Error('invalid-put-back-migrations'); }
  assert(file?.version === 1 && Object.keys(file).sort().join() === 'keeps,version' && Array.isArray(file.keeps) && file.keeps.length <= 1000
    && file.keeps.every(item => item && Object.keys(item).sort().join() === 'migration,reason,reviewed,sha256' && item.reviewed === true
      && /^[0-9]+_[a-zA-Z0-9_-]+\.sql$/.test(item.migration) && /^[a-f0-9]{64}$/.test(item.sha256)
      && typeof item.reason === 'string' && item.reason.trim() && item.reason.length <= 1000), 'invalid-put-back-migrations');
  return file.keeps;
}

const words = sql => sqlTokens(sql).map(token => token.kind === 'word' ? token.value.toLowerCase() : token.kind === 'symbol' ? token.value : '?');
// The table a schema statement creates or changes, by its last name part.
function subject(sql, after) {
  const list = sqlTokens(sql), word = index => list[index]?.kind === 'word' ? list[index].value.toLowerCase() : '';
  let at = list.findIndex((_, index) => word(index) === after) + 1;
  if (word(at) === 'if') at += word(at + 1) === 'not' ? 3 : 2;
  if (list[at + 1]?.value === '.') at += 2;
  return ['word','identifier'].includes(list[at]?.kind) ? list[at].value.toLowerCase() : undefined;
}
// A reference without one of these would stop the earlier Worker from deleting a parent row it has always deleted.
const releasesParents = list => list.every((word, index) => word !== 'references'
  || /^on delete (?:cascade|set null)/.test(list.slice(list.indexOf('on', index)).slice(0, 4).join(' '))
    && !list.slice(index + 1, list.indexOf('on', index)).includes('references'));

/** Why this SQL is not plainly additive, or undefined when it is: new tables, rows for them, indexes that refuse no
 * write, and columns the earlier Worker can leave out. `created` and `widened` collect the tables over a set of files. */
export function additive(sql, created, widened) {
  for (const statement of splitStatements(sql)) {
    const kind = schemaChange(statement), list = words(statement), table = kind === 'create table' ? subject(statement, 'table')
      : kind === 'add column' ? subject(statement, 'table') : kind === 'create index' ? subject(statement, 'on') : undefined;
    if (table && ['temp','temporary'].includes(list[1])) return 'it uses a temporary table';
    if (kind === 'create table' && table) {
      if (!releasesParents(list)) return `the new table ${table} can hold back a delete in an earlier table`;
      // One that may have stood there already is not known to be new.
      if (!list.includes('exists')) created.add(table);
    } else if (kind === 'add column' && table) {
      if (created.has(table)) continue;
      if (list.some(word => ['check','generated','as'].includes(word)) || !releasesParents(list)) return `the new column of ${table} can refuse an earlier write`;
      widened.add(table);
    } else if (kind === 'create index' && table) {
      if (!created.has(table) && (list.includes('unique') || list.filter(word => word === '(').length !== 1)) return `the new index on ${table} can refuse an earlier write`;
    } else {
      const data = dataStatement(statement);
      if (!data || !['insert','replace'].includes(data.verb) || !created.has(data.target)) return 'it does more than add tables, columns and indexes';
    }
  }
}

// INSERT INTO t VALUES(...) counts columns, so one more column breaks it. The earlier version's own modules show it.
async function countsColumns(api, worker, version, tables) {
  const content = await api.request(`/workers/workers/${worker}/versions/${version.versionId}?include=modules`)
    .catch(error => { if (error.status === 404) return null; throw error; });
  if (content?.id !== version.versionId || !Array.isArray(content.modules) || !content.modules.length
    || !content.modules.every(row => typeof row?.content_base64 === 'string')) throw changed('Cloudflare did not show the earlier version\'s code, so rer cannot tell whether it fits the added columns.');
  const code = content.modules.map(row => Buffer.from(row.content_base64,'base64').toString('utf8')).join('\n').replace(/\\[nrt]/g,' ');
  for (const [, table, next] of code.matchAll(/\b(?:insert(?:\s+or\s+[a-z]+)?|replace)\s+into\s+[\\"'`[]*([a-z_][a-z0-9_$]*)[\\"'`\]]*\s*(.)/gis))
    if (tables.has(table.toLowerCase()) && next !== '(') return table;
}

// The configured directory can be build output that this checkout has not made. The recorded hash says which copy is the applied one.
async function appliedSql(root, binding, {name, sha256}) {
  for (const directory of new Set([await migrationDirectory(root, binding, {fallback:'migrations/core'}), join(root,'migrations/core'), join(root,'migrations')])) {
    const sql = await regularBytes(join(directory, name), 512000).then(String, error => { if (error.code === 'ENOENT') return undefined; throw error; });
    if (sql !== undefined && hash(sql) === sha256) return sql;
  }
  throw changed(`This checkout does not hold the ${name} that was applied. Run the put-back from the checkout of the serving version.`);
}

/** Read-only. The live ledger must hold exactly the serving version's migrations, on the same database, and the
 * earlier version must keep working beside each one it does not know. Resolves to the kept migrations' names. */
export async function checkAddedMigrations({api, worker, root, prior, current, retained}) {
  const kept = [];
  for (const {binding, history, added} of addedMigrations(prior.migrations, current.migrations)) {
    const rewrites = await readMigrationRewrites(root), reviewed = [...reviewedReleases, ...await reviewedKeeps(root)];
    const recorded = history.map(row => ({...row, rewrites:rewrites.filter(item => item.migration === row.name && item.to === row.sha256)}));
    const {applied, pending, transition, claimed} = await readLedger(api, current.resources.d1.find(row => row.binding === binding).id, recorded, query);
    assert(!pending.length && !transition && !claimed
      && added.every(row => applied.some(item => item.name === row.name && item.sha256 === row.sha256)), 'changed-or-uncertain-migration-history');
    const created = new Set(), widened = new Set();
    for (const row of added) {
      const {name, sha256} = row;
      kept.push(name);
      if (reviewed.some(item => item.migration === name && item.sha256 === sha256)) continue;
      const reason = additive(await appliedSql(root, binding, row), created, widened);
      if (reason) throw changed(`${name} is not proven to work with the earlier version: ${reason}. A release can say so for its exact file in migrations/put-back.json (deploy-kit README, Going back).`);
    }
    const counted = widened.size ? await countsColumns(api, worker, retained, widened) : undefined;
    if (counted) throw changed(`The earlier version writes ${counted} by column count, and a newer migration added a column to it.`);
  }
  return kept;
}
