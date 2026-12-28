# First run

## Starter rows on a fresh deploy

A seed can declare its initial native records in `src/first-run.json`. For example, a documentation tool
can put a draft in the owner's list on first open:

```json
{
  "starter": {
    "rows": [
      { "table": "pages", "values": { "id": "getting-started", "title": "Getting started", "status": "draft" } }
    ]
  }
}
```

Wrap the server-only Worker entry with the same first-run module:

```ts
import { withFirstRun } from '@runeditrun/rer/modules/first-run'
import firstRun from './first-run.json'
export default withFirstRun(worker, { starter: firstRun.starter })
```

The ordinary deploy applies migrations before requesting the Worker's health route. The wrapper applies
the starter before that handler runs and also before the first application request, scheduled job,
queue message or inbound email. This works without setup answers and skips demo data. For a binding
other than `DB`, pass its name as `binding`.

List rows in dependency order, using native column names and string, number or null values. The batch
inserts only when the database has no product rows, including in tables outside the starter declaration.
Base excludes its infrastructure bookkeeping from that check. Its agent-door and provider settings
singletons count as empty only while they hold the untouched values their migrations write. Use optional
`whenEmpty` to check a bootstrap table explicitly. A seed whose migrations create a configuration
singleton can declare it in `bootstrap`, as `{ "table": "settings", "values": { "id": 1, "enabled": 0 } }`.
List the values its migrations write. Each column left out must still hold its literal column default,
so a column a later migration adds counts as the owner's once it is changed. A default the database
computes, such as `CURRENT_DATE`, cannot show what the row first held: declare that column's value, or
any row in the table counts as the owner's. Values compare exactly as the column stores them, so `2`
does not pass for a default of `TRUE`. SQLite stores a decimal default on a text column two ways, so
declare that one as a string. Name a column the migration fills with a generated value
the owner never edits, such as a random origin, in `"generated": ["origin"]`.
A single bootstrap entry accepts an empty table or one untouched row. For a table with several
migration-created rows, repeat its name in `bootstrap` and list the entire migrated set. For example:

```json
{ "bootstrap": [
  { "table": "profiles", "values": { "id": "staff", "enabled": 1 } },
  { "table": "profiles", "values": { "id": "visitor", "enabled": 0 } }
] }
```

Use the same value and generated columns for every entry in a table and include each row's stable
identity. Order is immaterial. Each stored row must match exactly one declaration and each declaration
must match exactly one stored row. A missing row (including an empty table), extra row, edit, or
ambiguous match makes first health record a skip. Take the values from the shipped migrations before
first health. The starter never writes to a bootstrap table. If a destination table has triggers, use
the seed's native setup, since trigger writes can reach other tables.

Base keeps the inserts, their archive provenance and the first decision on that D1 database in the same
transaction. A failed or ignored insert rolls back the batch so a corrected deploy can retry. Existing rows
in a guarded table, earlier first-run initialization, or a completed archive restore keep the starter from
running. Redeploys and upgrades keep the decision even after owners edit or delete all starter rows.

Use starter rows for useful seed defaults, such as a draft or checklist, and leave customer data and
external side effects to setup or native workflows. Keep the manifest import in the Worker entry.

## Company answers

`rer setup --answers FILE` takes what an agent knows about the company as one
`company` object (name, timeZone, locale, currency, email, phone, address, website, and what it offers:
offers, people, hours, about, or any key a seed takes). rer applies the shared keys to every seed the
same way: the setup fields a seed declares for them (Base's Business-field table) and `src/branding.json`
(timeZone, locale, currency, contact). A seed that takes first content commits `src/first-run.json`:

```json
{
  "opens": "online booking at /book",
  "takes": {
    "offers": { "label": "services", "default": [{ "name": "Initial evaluation", "minutes": 60 }] },
    "people": { "label": "practitioners", "optional": true },
    "hours": { "label": "weekly hours", "default": { "mon": "09:00-17:00" } },
    "location": { "label": "appointment location" },
    "website": { "label": "online appointment address" }
  },
  "requiresAny": [["location", "website"]]
}
```

When company content has been supplied (`content` is present in `src/first-run.json`, or passed through
`--answers`), production preflight requires each key in `takes` unless it has `optional: true` or `required: false`,
declares a `default`, or belongs to a `requiresAny` group. A group member with `required: true` still needs its own
answer unless it is optional or has a default. Each group lists at least two distinct keys from `takes`
and needs one non-empty value in `content`. A non-empty default meets that requirement once setup writes it
to `content`. The seed's own name that setup supplies when the company name is missing does not satisfy `name`.
With no `content`, production preflight does not refuse and the deploy proceeds with the seed's own defaults.
When `content` is supplied and a requirement is missing, the first production deploy and its dry run stop
before building and name each missing requirement. A redeploy to a Worker with an active production
deployment reports the missing requirements in a warning and continues.
For compatibility with Spool's original label-only manifest, its `projectName`, `website`
and `name` form one group. An explicit `requiresAny` declaration takes precedence.

Setup adds `"content"` (the company's values, each missing one from `default`, plus the shared keys), and
prints what it applied and what it assumed. When the seed takes `name`, setup records
`"contentNameAssumed"` so preflight can distinguish a supplied name from the seed's fallback.
The Worker entry wraps its handler:

```ts
import { withFirstRun } from '@runeditrun/rer/modules/first-run'
import firstRun from './first-run.json'
export default withFirstRun(worker, { content: firstRun.content, apply: applyFirstRun })
```

`apply(env, content)` writes the seed's rows as the installer, idempotently, and leaves anything the
owner already changed. It runs once per distinct content per database, never in a demo. A completed
archive restore skips this hook even if the archive is empty or the company answers later change.
Keep the destination closed until the restore completes or you abort it. An unfinished import
does not count as a completed restore.

Keep `src/first-run.json` private to the Worker. The reference and new foundation seeds
include `**/src/first-run.json` in Vite's `server.fs.deny` and register `firstRunInput()`
in `plugins` for the server-side JSON import. Public branding still comes from
`src/branding.json`.

Existing seeds own their Vite configuration. For a package-based seed, move its exact
`@runeditrun/rer` pin and lockfile to a release containing this change and import
`firstRunInput` from `@runeditrun/rer/first-run-input`. For a vendored seed, refresh
the CLI and onboarding copies and import it from `./scripts/base-onboarding/first-run-input.mjs`.
Merge the deny pattern into the seed's existing rules with strict file serving enabled,
and register the plugin. Keep any equivalent seed-owned protection and its server
loader, including rules for additional private files. Restart local review and
verify with synthetic first content that the Worker imports the file, a browser
request for it is refused, and the public page still renders.

Portability can replace installer drafts when their destination tables still contain exactly the
first-run rows. Use direct `INSERT INTO` or `INSERT OR IGNORE INTO` statements through the
marker's D1 binding with `.run()` or `.batch()`. Base records SHA-256 fingerprints from the
inserted rows, including IDs and revisions, alongside the applied marker. Updates and indirect
trigger writes do not establish installer ownership. A legacy marker that predates fingerprints
does not establish it either. The restore rechecks every certified row in the same batch as
publication.
