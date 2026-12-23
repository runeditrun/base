import { z } from 'zod'
import { canonicalJson } from '../../../../../modules/import-kit/src/d1/index.ts'
import { d1NativeLimits } from '../../../../../modules/d1-transport/limits.mjs'
import { personRedaction } from './person-redaction.server.ts'
import type { D1Database as KitDatabase, D1ImportContext, D1Sql, D1TargetAdapter, ImportMapping, Json, TargetRow } from '../../../../../modules/import-kit/src/d1/index.ts'
import { redactFields } from '../../../../../modules/import-kit/src/d1/field-redaction.ts'
import type { ParsedRecord, SourceRecord } from '../../../../../modules/import-kit/src/types.ts'

/** People arrive through Base import-kit: each source row becomes one `people`
 * row, `import_revision` marks it as imported, and undo removes it again. */
export const PERSON = 'person'
type Value = { name: string; email: string; details: Record<string, unknown> }

const sql = (text: string, ...params: unknown[]): D1Sql => ({ sql: text, params })
const value = (row: TargetRow) => row.value as unknown as Value
type PersonRow = { id: string; name: string; email: string; details: string; import_revision: string | null }
const personRow = (row: PersonRow): TargetRow => ({ destination: 'people', targetKind: PERSON, targetId: row.id, revision: row.import_revision ?? '', value: { name: row.name, email: row.email, details: JSON.parse(row.details) } })

const utf8 = new TextEncoder()
const hex = (text: string) => { let out = ''; for (const byte of utf8.encode(text)) out += byte.toString(16).toUpperCase().padStart(2, '0'); return out }
const field = (text: string) => `${utf8.encode(text).length}:${text}`
const fieldsSql = ['id', 'name', 'email', 'details', 'import_revision'].map(column => `length(CAST(${column} AS BLOB))||':'||${column}`).join('||')
// SQLite orders TEXT by its UTF-8 bytes.
const byteOrder = (a: string, b: string) => {
  const x = utf8.encode(a), y = utf8.encode(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i]
  return x.length - y.length
}
/** The whole imported set as two exact predicates, however many people it holds:
 * its count, and every field of every row as length-prefixed UTF-8 bytes in id
 * order, compared as hex so no byte (U+0000 included) is lost in transport. */
export function personSet(rows: TargetRow[], where?: D1Sql): D1Sql[] {
  const scope = `import_revision IS NOT NULL${where ? ` AND ${where.sql}` : ''}`, params = where?.params ?? []
  const text = [...rows].sort((a, b) => byteOrder(a.targetId, b.targetId))
    .map(row => [row.targetId, String(value(row).name), String(value(row).email), canonicalJson(value(row).details), row.revision].map(field).join('')).join('')
  return [
    sql(`(SELECT count(*) FROM people WHERE ${scope})=?`, ...params, rows.length),
    sql(`(SELECT hex(CAST(coalesce(group_concat(${fieldsSql},'' ORDER BY id),'') AS BLOB)) FROM people WHERE ${scope})=?`, ...params, hex(text)),
  ]
}

export const personTargets: D1TargetAdapter = {
  async read(db, _destination, kind, id) {
    if (kind !== PERSON) return undefined
    const row = await db.prepare('SELECT id,name,email,details,import_revision FROM people WHERE id=?').bind(id).first<PersonRow>()
    return row ? personRow(row) : undefined
  },
  async readMany(db, _destination, keys) {
    if (this.read !== personTargets.read) throw new Error('IMPORT_NATIVE_BULK_READ_OVERRIDE')
    const rows = new Map<string, PersonRow>(), selected = keys.filter(key => key.kind === PERSON)
    for (let offset = 0; offset < selected.length; offset += d1NativeLimits.variableNumber) {
      const chunk = selected.slice(offset, offset + d1NativeLimits.variableNumber)
      const { results } = await db.prepare(`SELECT id,name,email,details,import_revision FROM people WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk.map(key => key.id)).all<PersonRow>()
      for (const row of results) rows.set(row.id, row)
    }
    return keys.map(({ kind, id }) => { const row = kind === PERSON ? rows.get(id) : undefined; return row ? personRow(row) : undefined })
  },
  matches(row, _destination, _kind, id) {
    return row
      ? sql('EXISTS(SELECT 1 FROM people WHERE id=? AND name=? AND email=? AND details=? AND import_revision IS ?)', id, value(row).name, value(row).email, canonicalJson(value(row).details), row.revision || null)
      : sql('NOT EXISTS(SELECT 1 FROM people WHERE id=?)', id)
  },
  matchesCount(count) { return sql('(SELECT count(*) FROM people WHERE import_revision IS NOT NULL)=?', count) },
  matchesMany: (rows) => personSet(rows),
  write(row) {
    const { name, email, details } = value(row)
    return [sql("INSERT INTO people(id,name,email,details,created_at,import_revision) VALUES(?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'),?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,email=excluded.email,details=excluded.details,import_revision=excluded.import_revision",
      row.targetId, name, email, canonicalJson(details), row.revision)]
  },
  remove(_destination, _kind, id) { return [sql('DELETE FROM people WHERE id=?', id)] },
  redaction: (db, _destination, fields) => personRedaction(db, fields),
  // One query for the whole imported set, however many people it holds.
  async list(db) {
    const { results } = await db.prepare('SELECT id,name,email,details,import_revision FROM people WHERE import_revision IS NOT NULL ORDER BY id').all<PersonRow>()
    return results.map(personRow)
  },
}

const personInput = z.object({
  ref: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  name: z.string().trim().min(1).max(200), email: z.string().email().max(320),
  details: z.record(z.string(), z.unknown()).default({}),
}).strict()

/** Accept the seed's people bundle or individual records in a JSON array.
 * Unsupported record shapes remain visible as reviewed rejections. */
export function parsePeople(input: Json, index: number): ParsedRecord | ParsedRecord[] {
  if (input && !Array.isArray(input) && typeof input === 'object' && Object.keys(input).length === 1 && Array.isArray(input.people)) {
    return input.people.map((person, row) => parsePerson(person, `${index}:${row}`))
  }
  return parsePerson(input, String(index))
}
function parsePerson(input: Json, index: string): ParsedRecord {
  const parsed = personInput.safeParse(input)
  if (!parsed.success) return { kind: 'unsupported', sourceId: `unsupported:${index}`, payload: input }
  const { ref, name, email, details } = parsed.data
  return { kind: PERSON, sourceId: ref, payload: { name, email, details: details as Record<string, Json> } }
}
export const peopleMapping: ImportMapping = {
  version: 'v1', map: (record) => record.kind === PERSON
    ? { effects: [{ targetKind: PERSON, targetId: record.sourceId, value: record.payload }] }
    : { effects: [], rejection: 'Unsupported record: expected ref, name, email and optional details. Only inert people records are supported.' },
}

/** How one person is named in another's record: their ids, in reactions. An
 * erasure takes them out of what is kept, and a plan out of a later file. */
export const personReferences = (id: string, details: Record<string, unknown>) =>
  [...new Set([id, ...(typeof details.sourceUserId === 'string' && details.sourceUserId.length ? [details.sourceUserId] : [])])]
    // Optional: a person need not appear in anyone's reactions.
    .map(value => ({ path: ['details', 'reactions', '*', 'users', '*'], value, optional: true }))
/** Every record is one whole person, so nobody else's is left out with them. */
export const withoutErasedPeople = (record: SourceRecord, erased: readonly SourceRecord[]): Json =>
  redactFields(record.payload, erased.flatMap(({ sourceId, payload }) => {
    const details = (payload as Partial<Value> | null)?.details
    return personReferences(sourceId, details && typeof details === 'object' ? details : {})
  }))

/** Imports belong to an operator role, not to an operator row: an archive carries the jobs
 * but never the people who signed in, so a restored installation's owner is a new row with
 * the same role. Every call re-checks, inside its own D1 batch, that the operator is still
 * active in that role. Imports apply one person per batch. */
export function peopleImportContext(db: D1Database, operator: { id: string; role: string }, extra: Partial<D1ImportContext> = {}): D1ImportContext {
  return {
    destination: 'people', namespace: 'people', mappingVersion: 'v1', batchSize: 1,
    storage: { database: db as unknown as KitDatabase, targets: personTargets },
    authorization: { principalId: `role:${operator.role}`, predicate: () => sql("EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role=? AND role IN ('owner','admin'))", operator.id, operator.role) },
    ...extra,
  }
}
