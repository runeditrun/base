# Adopt custom fields in a seed

A seed adopts the door by declaring its record types and wiring each door once.
The reference adoption is Base's `default-seed` People; every step below names
the file there that does it. A field is finished only when every door carries it:
create, edit, list row, search, filter, CSV, JSON, and the archive round trip.

## 1. Copy the module and add the migration

Copy `modules/custom-fields/` from the selected Base revision to the seed's
modules folder (for example `src/modules/custom-fields/`) and record it in
`base-copies.json` like the seed's other Base copies, then run
`rer refresh-base --ref <that Base commit>`. The module imports nothing outside
its folder and runs in Workers; keep it out of browser bundles.

Add one forward migration under the seed's next unused number: the body of
`schema/0001_custom_fields.sql`, then one trigger per adopted record table, so a
record's values leave with it by every delete path:

```sql
CREATE TRIGGER cf_values_ticket_deleted AFTER DELETE ON tickets BEGIN
  DELETE FROM cf_values WHERE scope = '' AND record_type = 'ticket' AND record_id = OLD.id;
END;
```

In a seed whose database holds several customers, match the record's own
customer column instead of `''` (`scope = OLD.workspace_id`), so deleting one
customer's record never touches another's values under the same id.

It creates tables and triggers only; no existing row is read or changed
(reference: `default-seed/migrations/core/0045_custom_fields.sql`). Then run
the seed's re-lock so its migration inventory and digests include it.

## 2. Declare the record types

One server file names them; `type` is the stored key and never changes:

```ts
import { createCustomFields } from '../modules/custom-fields/index.ts'
export const TICKET = 'ticket'
export const ticketFields = (db: D1Database, workspace = '') =>
  createCustomFields({ db, scope: workspace, recordTypes: [{ type: TICKET, label: 'Tickets', table: 'tickets' }] })
```

`table` (and `idColumn` when it is not `id`) lets each value write check that its
record still exists, so a record deleted mid-request is not left with values.

A seed whose database holds several customers (workspaces, accounts) passes
the signed-in caller's workspace id as `scope` on every construction; never a
value read from the request body. Reference: `people/fields.server.ts`.

## 3. Route the definitions page

After the seed's own sign-in check, route one path (the reference uses
`/app/fields`) to `fields.page(request, { actor, canDefine }, respond)`, with
`canDefine` true for the owner (or the role the seed lets shape records), and
`respond` wrapping `{ title, body, status }` in the seed's page shell. Link it
from the operator app. Reference: `people/page.server.ts`, `people/shell.server.ts`.

## 4. Create and edit forms

Put `await fields.formInputs(TYPE, values?, errors?)` inside each form. On post,
`const parsed = await fields.parse(TYPE, form, 'create' | 'edit')`; on errors
re-render with `formInputs(TYPE, form, parsed.errors)` and status 400. On
success put `fields.saveStatements(TYPE, id, parsed.values)` in the **same**
`db.batch` as the record's insert or update. JSON APIs pass the body's `fields`
object to `parse`. Reference: `people/page.server.ts`, `people/edit-page.server.ts`,
`people/routes.ts` (`POST /api/people` with `fields`).

## 5. List rows, search and filters

- Rows: `fields.read(TYPE, ids)` once per page, then `fields.rowSummary(TYPE, values.get(id))`.
- Search: OR `fields.searchSql(TYPE, 'tickets.id', q)` into the seed's text search.
- Filters: `fields.readFilters(TYPE, url.searchParams)`, AND `fields.filterSql(...)`
  into the list query, and add `fields.filterInputs(TYPE, filters)` to its GET form.
Reference: `people/list.server.ts`.

## 6. CSV and JSON downloads

Downloads follow the list's search and filters (`fields.filterQuery(q, filters)`
on the links). CSV: append `csvHeader(TYPE)` and `csvCells(TYPE, values)` to the
seed's columns and serialise with `toCsv`. JSON: each record gets
`fields: await jsonValues(TYPE, values)`, and the document carries
`fields: await jsonFields(TYPE)`. A subject's own export takes
`await subjectValues(TYPE, id)`, which includes archived fields' values.
Reference: `people/list.server.ts`, `people/repository.server.ts` (`exportPerson`).

## 7. Erasure and the archive

Add `cf_values` as an edge of each adopted record's erasure declaration:
`{ table: 'cf_values', from: 'tickets', where: "scope='' AND record_type='ticket' AND record_id=?", params: ['id'] }`
(a multi-customer seed: `"scope=? AND record_type='ticket' AND record_id=?"`, `params: ['workspace_id', 'id']`)
(reference: `people/erasure.ts`). The archive needs nothing: `cf_fields` and
`cf_values` travel with every other table unless the seed's portability policy
excludes them, so check `excludeTables` names neither.

## 8. Prove it

On a local run: define a choice field and a date field, create a record with
values, see them on its row, find it by searching a value and by filtering,
download CSV and JSON, edit one value, archive and restore the field, then
`rer export`, reset, `rer import`, and see the same values on the same rows.
