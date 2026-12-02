import type { Store } from './definitions.ts'
import type { FieldDefinition, FieldError, FieldValues, ParsedValues } from './types.ts'

export const TEXT_MAX = 500
export const FORM_PREFIX = 'field.'
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/
export function identifier(name: string) {
  if (!IDENTIFIER.test(name)) throw new Error(`custom-fields: ${name} is not a table or column name`)
  return name
}
const NUMBER = /^-?(\d+(\.\d*)?|\.\d+)$/
const NUMBER_MAX = 30
const IDS_PER_QUERY = 80

export type Input = FormData | URLSearchParams | Record<string, unknown>
const isForm = (input: Input): input is FormData | URLSearchParams => input instanceof URLSearchParams || (typeof FormData !== 'undefined' && input instanceof FormData)

function validDate(text: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!match) return false
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]))
  return date.getUTCFullYear() === +match[1] && date.getUTCMonth() === +match[2] - 1 && date.getUTCDate() === +match[3]
}

/** One field's raw input as its stored text, or an error message. */
export function normalize(field: FieldDefinition, raw: unknown): { value: string | null } | { message: string } {
  if (raw === null || (typeof raw === 'string' && raw.trim() === '')) return field.required ? { message: `${field.label} is required.` } : { value: null }
  if (field.kind === 'number' && typeof raw === 'number') raw = Number.isFinite(raw) ? String(raw) : ''
  if (typeof raw !== 'string') return { message: `${field.label} must be text.` }
  const text = raw.trim().replace(/\s+/g, ' ')
  switch (field.kind) {
    case 'text': return text.length <= TEXT_MAX ? { value: text } : { message: `${field.label} holds at most ${TEXT_MAX} characters.` }
    case 'number': {
      // Stored as typed (less commas): a long reference or leading zeros keep every digit.
      const plain = text.replace(/,/g, '')
      return NUMBER.test(plain) && plain.length <= NUMBER_MAX ? { value: plain } : { message: `${field.label} must be a number of at most ${NUMBER_MAX} digits.` }
    }
    case 'date': return validDate(text) ? { value: text } : { message: `${field.label} must be a date (YYYY-MM-DD).` }
    case 'choice': {
      const choice = field.choices.find(option => option.toLowerCase() === text.toLowerCase())
      return choice ? { value: choice } : { message: `${field.label} must be one of: ${field.choices.join(', ')}.` }
    }
  }
}

/** Reads a create or edit form (inputs named `field.<key>`) or a JSON object keyed
 * by field key. On `create` a required field must be present; on `edit` a field the
 * input leaves out keeps its value, and an empty one clears it. A JSON key that
 * names no active field is refused, never dropped. */
export function parseValues(active: FieldDefinition[], input: Input | undefined | null, mode: 'create' | 'edit'): ParsedValues {
  const values = new Map<string, string | null>(), errors: FieldError[] = []
  const form = input && isForm(input) ? input : null
  const object = input && !form ? input as Record<string, unknown> : {}
  if (input && !form && (typeof input !== 'object' || Array.isArray(input))) return { ok: false, errors: [{ key: '', label: 'Fields', message: 'Fields must be an object keyed by field key.' }] }
  if (!form) {
    for (const key of Object.keys(object)) {
      if (!active.some(field => field.key === key)) errors.push({ key, label: key, message: `${key} is not a field here.` })
    }
  }
  for (const field of active) {
    const present = form ? form.has(FORM_PREFIX + field.key) : Object.hasOwn(object, field.key)
    if (!present) {
      if (mode === 'create' && field.required) errors.push({ key: field.key, label: field.label, message: `${field.label} is required.` })
      continue
    }
    const result = normalize(field, form ? form.get(FORM_PREFIX + field.key) : object[field.key])
    if ('message' in result) errors.push({ key: field.key, label: field.label, message: result.message })
    else values.set(field.key, result.value)
  }
  return errors.length ? { ok: false, errors } : { ok: true, values }
}

/** Statements that write parsed values for one record. Put them in the same batch
 * as the record's own insert or update, so a record never lands without its values.
 * Each statement resolves its field by key inside this scope, so a value can only
 * attach to this customer's active field. */
export function saveStatements(store: Store, recordType: string, recordId: string, values: Map<string, string | null>): D1PreparedStatement[] {
  const at = store.now()
  const declared = store.recordTypes.find(type => type.type === recordType)
  const live = declared?.table ? ` AND EXISTS(SELECT 1 FROM ${identifier(declared.table)} WHERE ${identifier(declared.idColumn ?? 'id')}=?)` : ''
  return [...values].map(([key, value]) => value === null
    ? store.db.prepare('DELETE FROM cf_values WHERE scope=? AND record_type=? AND record_id=? AND field_id=(SELECT id FROM cf_fields WHERE scope=? AND record_type=? AND field_key=?)')
      .bind(store.scope, recordType, recordId, store.scope, recordType, key)
    : store.db.prepare(`INSERT INTO cf_values(scope,record_type,record_id,field_id,value,updated_at) SELECT scope,record_type,?,id,?,? FROM cf_fields WHERE scope=? AND record_type=? AND field_key=?${live} ON CONFLICT(scope,record_type,record_id,field_id) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`)
      .bind(recordId, value, at, store.scope, recordType, key, ...(live ? [recordId] : [])))
}

/** Removes every value of one record: put it in the batch that deletes the record. */
export const deleteStatement = (store: Store, recordType: string, recordId: string) =>
  store.db.prepare('DELETE FROM cf_values WHERE scope=? AND record_type=? AND record_id=?').bind(store.scope, recordType, recordId)

/** Active fields' values for the given records, keyed by record id then field key;
 * archived fields' values too with `includeArchived` (a subject's own export). */
export async function readValues(store: Store, recordType: string, ids: readonly string[], includeArchived = false): Promise<Map<string, FieldValues>> {
  const result = new Map<string, FieldValues>()
  const unique = [...new Set(ids)]
  for (let start = 0; start < unique.length; start += IDS_PER_QUERY) {
    const chunk = unique.slice(start, start + IDS_PER_QUERY)
    const rows = (await store.db.prepare(`SELECT v.record_id,f.field_key,v.value FROM cf_values v JOIN cf_fields f ON f.id=v.field_id AND f.scope=v.scope AND f.record_type=v.record_type WHERE v.scope=? AND v.record_type=?${includeArchived ? '' : ' AND f.archived_at IS NULL'} AND v.record_id IN (${chunk.map(() => '?').join(',')})`)
      .bind(store.scope, recordType, ...chunk).all<{ record_id: string; field_key: string; value: string }>()).results
    for (const row of rows) {
      const values = result.get(row.record_id) ?? {}
      values[row.field_key] = row.value
      result.set(row.record_id, values)
    }
  }
  return result
}
