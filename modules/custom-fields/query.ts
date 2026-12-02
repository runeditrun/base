import type { Store } from './definitions.ts'
import type { FieldDefinition, SqlFragment } from './types.ts'
import { FORM_PREFIX } from './values.ts'

const COLUMN = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/
const like = (text: string) => `%${text.replace(/[\\%_]/g, character => `\\${character}`)}%`

function column(idColumn: string) {
  if (!COLUMN.test(idColumn)) throw new Error(`custom-fields: ${idColumn} is not a column name`)
  return idColumn
}

const exists = (store: Store, recordType: string, idColumn: string, condition: string, params: string[]): SqlFragment => ({
  sql: `EXISTS(SELECT 1 FROM cf_values cfv JOIN cf_fields cff ON cff.id=cfv.field_id AND cff.scope=cfv.scope AND cff.record_type=cfv.record_type WHERE cfv.scope=? AND cfv.record_type=? AND cfv.record_id=${column(idColumn)} AND cff.archived_at IS NULL AND ${condition})`,
  params: [store.scope, recordType, ...params],
})

/** True for records with any active field value containing `text`: OR it into the
 * seed's own text search. `idColumn` is the record's id column, e.g. `people.id`. */
export function searchSql(store: Store, recordType: string, idColumn: string, text: string): SqlFragment {
  const query = text.trim()
  if (!query) return { sql: '0', params: [] }
  return exists(store, recordType, idColumn, "cfv.value LIKE ? ESCAPE '\\'", [like(query)])
}

/** At most this many filters apply at once, which keeps a list query inside D1's
 * 100 bound parameters alongside the seed's own. */
export const MAX_FILTERS = 10

/** The filters a list URL carries as `field.<key>=value`, for active fields only. */
export function readFilters(active: FieldDefinition[], params: URLSearchParams): Map<string, string> {
  const filters = new Map<string, string>()
  for (const field of active) {
    if (filters.size === MAX_FILTERS) break
    const value = params.get(FORM_PREFIX + field.key)?.trim()
    if (value) filters.set(field.key, value.slice(0, 500))
  }
  return filters
}

/** AND it into the list query: text fields match by containing the value, the
 * others exactly (choice and text without regard to case). */
export function filterSql(store: Store, active: FieldDefinition[], recordType: string, idColumn: string, filters: Map<string, string>): SqlFragment {
  const parts: SqlFragment[] = []
  for (const [key, value] of filters) {
    const field = active.find(candidate => candidate.key === key)
    if (!field) continue
    parts.push(field.kind === 'text'
      ? exists(store, recordType, idColumn, "cff.field_key=? AND cfv.value LIKE ? ESCAPE '\\'", [key, like(value)])
      : exists(store, recordType, idColumn, 'cff.field_key=? AND cfv.value=? COLLATE NOCASE', [key, value]))
  }
  if (!parts.length) return { sql: '1', params: [] }
  return { sql: parts.map(part => part.sql).join(' AND '), params: parts.flatMap(part => part.params) }
}
