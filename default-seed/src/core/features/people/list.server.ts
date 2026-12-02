import type { CustomFields } from '../../../../../modules/custom-fields/index.ts'
import { headers } from './shell.server'
import { PERSON } from './fields.server'

// The people list: search (name, email and every field value), field filters, and
// the CSV and JSON downloads of exactly what the list shows.
export interface ListQuery { text: string; filters: Map<string, string> }
export type PersonRow = { id: string; name: string; email: string; created_at: string }
const like = (text: string) => `%${text.replace(/[\\%_]/g, character => `\\${character}`)}%`

export async function listQuery(fields: CustomFields, url: URL): Promise<ListQuery> {
  return { text: (url.searchParams.get('q') ?? '').trim().slice(0, 200), filters: await fields.readFilters(PERSON, url.searchParams) }
}

export async function findPeople(db: D1Database, fields: CustomFields, query: ListQuery, limit: number) {
  const search = fields.searchSql(PERSON, 'people.id', query.text)
  const filter = await fields.filterSql(PERSON, 'people.id', query.filters)
  const text = query.text ? `(people.name LIKE ? ESCAPE '\\' OR people.email LIKE ? ESCAPE '\\' OR ${search.sql})` : '1'
  const rows = (await db.prepare(`SELECT id,name,email,created_at FROM people WHERE ${text} AND ${filter.sql} ORDER BY created_at DESC, id DESC LIMIT ?`)
    .bind(...(query.text ? [like(query.text), like(query.text), ...search.params] : []), ...filter.params, limit).all<PersonRow>()).results
  return { rows, values: await fields.read(PERSON, rows.map(row => row.id)) }
}

const DOWNLOAD_LIMIT = 10_000

/** GET /app/people.csv and /app/people.json: the list's matches, field values included.
 * More matches than one download holds is refused, never cut short. */
export async function peopleDownload(db: D1Database, fields: CustomFields, url: URL, format: 'csv' | 'json') {
  const { rows, values } = await findPeople(db, fields, await listQuery(fields, url), DOWNLOAD_LIMIT + 1)
  if (rows.length > DOWNLOAD_LIMIT) return new Response(`More than ${DOWNLOAD_LIMIT} people match. Narrow the list with a search or filter and download each part; rer export saves everything.\n`, { status: 413, headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } })
  const disposition = { 'content-disposition': `attachment; filename="people.${format}"` }
  if (format === 'csv') {
    const table = [['Name', 'Email', 'Added', ...await fields.csvHeader(PERSON)]]
    for (const row of rows) table.push([row.name, row.email, row.created_at, ...await fields.csvCells(PERSON, values.get(row.id))])
    return new Response(fields.toCsv(table), { headers: { ...headers, ...disposition, 'content-type': 'text/csv; charset=utf-8' } })
  }
  const people = []
  for (const row of rows) people.push({ id: row.id, name: row.name, email: row.email, created_at: row.created_at, fields: await fields.jsonValues(PERSON, values.get(row.id)) })
  return new Response(JSON.stringify({ fields: await fields.jsonFields(PERSON), people }, null, 2), { headers: { ...headers, ...disposition, 'content-type': 'application/json; charset=utf-8' } })
}
