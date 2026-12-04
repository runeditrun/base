# First run

A seed's first-run hook. `rer setup --answers FILE` takes what an agent knows about the company as one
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
owner already changed. It runs once per distinct content per database, never in a demo.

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
