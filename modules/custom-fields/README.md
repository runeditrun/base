# Custom fields

The owner's own fields on a seed's records, carried through every door: a
definitions page where the owner adds a text, choice, date or number field to a
record type; inputs on the record's create and edit forms; values on list rows;
search and filters; CSV and JSON downloads; and the installation archive (`rer
export` / `rer import`), which carries both tables with no extra policy.

A seed adopts it by declaring its record types and wiring each door once. Start
with the [adoption recipe](ADOPTING.md). The reference adoption is Base's
`default-seed` People (`default-seed/src/core/features/people/fields.server.ts`).

## Data

`schema/0001_custom_fields.sql` creates two tables and nothing else:

| Table | Holds |
| --- | --- |
| `cf_fields` | One row per field: `scope`, `record_type`, stable `field_key`, `label`, `kind`, `choices` (JSON array), `required`, `position`, `archived_at`. |
| `cf_values` | One row per record and field: `scope`, `record_type`, `record_id`, `field_id`, `value` (the text people read). |

- Fields are never deleted. **Archive** hides a field from forms, rows, search,
  filters and downloads and keeps its values; **Restore** brings them back.
- Choices are only ever added, so a stored value always names a live choice.
  A choice value is stored as its label; a number as typed less commas (`1,200`
  is `1200`; `007` keeps its zeros), at most 30 characters; a date as
  `YYYY-MM-DD`; text on one line, at most 500 characters.
- `scope` keeps customers apart in a seed whose database holds several (a
  workspace or account id). Every read and write filters by the scope the door
  was constructed with; a single-business seed leaves it `''`.
- The tables hold no foreign key to the seed's own records. Each adopted record
  table gets an `AFTER DELETE` trigger that deletes its values (step 1 of the
  recipe), and an erasure declaration names `cf_values` as an edge, so a
  record's values leave with it by every delete path.

## API

`createCustomFields({ db, recordTypes, scope? })`: construct per request.
`recordTypes` is `[{ type: 'ticket', label: 'Tickets' }, ...]`; `type` is a
lowercase key values are stored under and must never change. Add `table` (and
`idColumn` when not `id`) so a value is only written while its record exists.

| Method | Use |
| --- | --- |
| `page(request, { actor, canDefine }, respond)` | The definitions page (GET/POST). Route its path here after the seed's sign-in. `respond({ title, body, status })` wraps the body in the seed's page shell. Refuses cross-site posts and edits without `canDefine`. |
| `parse(type, input, 'create' \| 'edit')` | Reads a form (inputs named `field.<key>`) or a JSON object keyed by field key. `create` enforces required fields; `edit` leaves fields absent from the input as they are and clears an emptied one. Unknown JSON keys are refused. Returns `{ ok, values }` or `{ ok: false, errors }`. |
| `saveStatements(type, id, values)` | D1 statements for the record's batch, so it never lands without its values. |
| `deleteStatement(type, id)` | Deletes a record's values (the trigger already does; use it where a seed deletes without one). |
| `read(type, ids)` | `Map<id, { key: value }>` for active fields. |
| `subjectValues(type, id)` | One record's values in every field, archived ones included: for its subject's own export. |
| `formInputs(type, values?, errors?)` | Labelled inputs for the create/edit form, filled from stored values or the posted form. |
| `rowSummary(type, values)` | "Label: value · Label: value" for a list row. |
| `searchSql(type, idColumn, text)` | `{ sql, params }` to OR into the seed's text search. |
| `readFilters(type, searchParams)` / `filterSql(type, idColumn, filters)` / `filterInputs(type, filters)` | Field filters from `field.<key>=value` URL params (at most 10 apply), as SQL to AND into the list query and as inputs for its GET form. |
| `filterQuery(text, filters)` | The query string that keeps search and filters on download links. |
| `csvHeader(type)` / `csvCells(type, values)` / `toCsv(rows)` | CSV columns headed by field labels; `toCsv` quotes per RFC 4180 and neutralises formula cells. |
| `jsonValues(type, values)` / `jsonFields(type)` | A record's `fields` object keyed by field key (a number as a JSON number when that keeps every digit), and what each key means. |
| `define`, `archive`, `restore`, `addChoice`, `fields`, `active` | The definitions API the page uses, for a seed's own settings screen or agent tools. |

`idColumn` is a plain column name such as `tickets.id`; anything else throws.
