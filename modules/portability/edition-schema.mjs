import { insist } from './storage.mjs';
import { sha256 } from './hash.mjs';

// Use the same SQLite projection when taking the measurement and when checking
// it inside a write batch. Include excluded edition tables and every explicit
// behavioral object, even a trigger on a bookkeeping table.
// The runners own migration ledgers. The transfer service creates three
// optional sidecars and records its per-job scratch table names. A new table
// with a similar prefix must still change the measurement.
const definitions = `WITH copies(name) AS (
  SELECT 'rer_portability_' || CASE j.kind WHEN 'import' THEN 'stage' WHEN 'export' THEN 'snap' END
    || '_' || replace(j.id,'-','') || '_' || t.key
  FROM rer_portability_jobs j, json_each(j.metadata,
    CASE j.kind WHEN 'import' THEN '$.targets' WHEN 'export' THEN '$.manifest.tables' END) t
  WHERE (j.kind='export' AND j.phase IN ('building','complete'))
     OR (j.kind='import' AND j.phase IN ('staging','applying'))
)
SELECT json_group_array(json_array(type,name,tbl_name,sql)) AS ddl FROM (
  SELECT type,name,tbl_name,sql FROM sqlite_master WHERE sql IS NOT NULL
  AND lower(name) NOT GLOB 'sqlite_*' AND lower(name) NOT GLOB '_cf_*'
  AND (type <> 'table' OR (name NOT IN (
    'd1_migrations','rer_migrations','_rer_deploy_migrations','_rer_portability_migrations',
    'rer_portability_import_leases','rer_portability_object_inventory','rer_portability_recovery_audit'
  ) AND name NOT IN (SELECT name FROM copies UNION ALL SELECT name || '_meta' FROM copies)))
  ORDER BY name,type)`;

async function readDefinitions(db) {
  const row = await db.prepare(definitions).first();
  return row.ddl;
}

/** Measure a trusted, independently migrated edition database at build time. */
export async function editionSchemaIdentity(db) {
  return sha256(await readDefinitions(db));
}

/** SQLite evaluates only the selected CASE branch. Malformed JSON aborts
 * the whole write batch independently of any mutable destination trigger. */
export async function editionSchemaGuards(db, config) {
  if (config.editionSchema === undefined) return [];
  const observed = await readDefinitions(db);
  insist(await sha256(observed) === config.editionSchema, 'schema_mismatch:edition', 409);
  return [db.prepare(`SELECT CASE WHEN (${definitions}) IS ? THEN 1 ELSE json('EDITION_SCHEMA_CHANGED') END`).bind(observed)];
}
