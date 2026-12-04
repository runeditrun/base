import { sealGuards } from '../dependencies/installation-seals/registry.mjs';
import { schemaSQL } from './schema-identity.mjs';
import { all, quote, statement } from './storage.mjs';

// The installation-key rotation controller's write fences are installation-local,
// like its two rer_installation_* tables. Only its exact definition is exempt
// from the archive schema identity; any other trigger, including a changed one
// with the same name, remains schema evidence.
const guardName = /^rer_seal\$([a-z][a-z0-9_]{0,62})\$([a-z][a-z0-9_]{0,62})\$[01]$/;
export function sealGuardObject({ name, type, table, sql }) {
  const match = type === 'trigger' && typeof sql === 'string' && guardName.exec(name);
  if (!match || match[1] !== table) return false;
  const expected = sealGuards({ table, column: match[2] }).find(guard => guard.name === name);
  try { return schemaSQL(sql) === schemaSQL(expected.sql); } catch { return false; }
}

// Same envelope shape as the write fence: the key ID is the 43-character tail.
const keyId = column => `CASE WHEN typeof(${column})='text' AND substr(${column},-44,1)='.' AND
  length(${column})-length(replace(${column},'.',''))=2 AND substr(${column},-43) NOT GLOB '*[^A-Za-z0-9_-]*'
  THEN substr(${column},-43) END`;

/** Restored sealed rows the destination's verified current key cannot open.
 * Reads the staged copies; reports counts and public key IDs, never values. */
export async function sealedRowsToReopen(db, targets, copies) {
  const registry = await statement(db, "SELECT 1 AS found FROM sqlite_master WHERE type='table' AND name='rer_installation_sealed_columns'").first();
  if (!registry) return [];
  const reopen = [];
  for (const store of await all(db, 'SELECT table_name,cipher_column,verified_kid FROM rer_installation_sealed_columns ORDER BY table_name,cipher_column')) {
    const target = targets.find(t => t.name === store.table_name);
    if (!copies[store.table_name] || !target?.columns.some(c => c.name === store.cipher_column)) continue;
    const groups = await all(db, `SELECT ${keyId(quote(store.cipher_column))} AS kid,count(*) AS n FROM ${quote(copies[store.table_name])} GROUP BY 1 ORDER BY 1`);
    const stale = groups.filter(group => group.kid === null || group.kid !== store.verified_kid);
    if (!stale.length) continue;
    reopen.push({ table: store.table_name, column: store.cipher_column, verifiedKeyId: store.verified_kid ?? null,
      rows: stale.reduce((sum, group) => sum + group.n, 0), untagged: stale.find(group => group.kid === null)?.n ?? 0,
      keyIds: Object.fromEntries(stale.filter(group => group.kid !== null).map(group => [group.kid, group.n])) });
  }
  return reopen;
}

// The column no longer holds only current-key envelopes. The next rotation or
// reopen verifies it again before any key retirement.
export const unverifySealedColumns = (db, reopen) => reopen.map(({ table, column }) =>
  statement(db, 'UPDATE rer_installation_sealed_columns SET verified_kid=NULL WHERE table_name=? AND cipher_column=?', table, column));

export function sealedRowsLine(reopen, invocation = 'rer') {
  if (!Array.isArray(reopen) || !reopen.length) return undefined;
  return reopen.map(({ table, column, rows, untagged, keyIds, verifiedKeyId }) => {
    const ids = Object.keys(keyIds ?? {});
    const sealed = [...(ids.length ? ['key ID ' + ids.join(', ')] : []), ...(untagged ? [`${untagged} untagged from before the first rotation`] : [])].join('; ');
    const values = `${rows} restored ${table}.${column} value${rows === 1 ? '' : 's'}`;
    return verifiedKeyId ? `${values} need an older installation key (${sealed}). The current key ${verifiedKeyId} cannot open them yet; the rows are kept.`
      : `${values} are not verified under the current installation key (${sealed}): this column's last rotation, reopen or restore is unverified. The rows are kept.`;
  }).join('\n') + `\nKeep those keys in this environment's private retired custody and run ${invocation} deploy --reopen-installation-key KID with one retained retired key ID; reopen tries every retained retired key, so untagged values need no ID of their own. Reopen refuses with installation_key_unavailable before any provider write while custody is missing.`;
}
