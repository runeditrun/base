# Agent instructions

This repository is a complete product the company can run as it is or change to
fit. `CONTRACT.md` says what it does and `HANDOVER.md` where its work stands. Any
part of it (UI, logic, schema, infrastructure) may be changed for the company
that runs it.

## Launch for review

For a local look (nothing set up for a company), run these two lines from the
checkout root (the second with the version the first prints):

```sh
npm view @runeditrun/rer time dist-tags --json | node -e 'const p=JSON.parse(require("fs").readFileSync(0)),t=p.time,l=t[p["dist-tags"].latest];console.log(Object.keys(t).filter(v=>/^\d+\.\d+\.\d+$/.test(v)&&t[v]<=l&&Date.now()-Date.parse(t[v])>=6e5).sort((a,b)=>t[a]<t[b]?-1:1).pop())'
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev
```

It installs and sets up a fresh checkout by itself; a first launch can take
several minutes, and running it again resumes. Give the owner the `RER_READY`
address and the `RER_OPEN` link. `RER_OPEN` is a sign-in credential for the
owner only. Stop with `rer dev --stop`.

Every `rer` in this file means `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION`,
run from the project folder with Node 22 or later. `VERSION` is the one version
the first line prints (the newest npm has listed for 10 minutes); use it for the
whole session.

## Set up for a company

To set this seed up for a company (its name, brand and data, a deploy to its own
Cloudflare account, or a connection to the company's own agent), follow
[github.com/runeditrun/agent-harness](https://github.com/runeditrun/agent-harness):
its `README.md`, then `skills/bring-it-up`. Use the company's records, supplied
answers and declared defaults.

## Run it locally

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

`RER_OPEN` from `rer dev` opens the app signed in as the owner; `rer dev --as
THEIR_EMAIL` signs in an invited member. The other verbs are `rer verify`,
`rer reset --yes` (destroys local data), `rer deploy`, `rer smoke --environment
NAME` (checks a deployed copy and the core job `OPERATIONS.json` declares under
`smoke`), `rer signin --as operator --environment NAME` (a link for the member
account rer keeps for agents) and `rer describe` (lists every verb, flag and
effect). `rer export --output FILE` and `rer import --input FILE` save and
restore an installation archive into an empty destination. Run the project's
pnpm as `rer pnpm ARGS`. Move the rer pin and the vendored agent door together
with `node ../base/foundation/pin-move.mjs --to VERSION` from the seed root.

## Bring existing data in

Sign in as the owner and open `/app/import` on the destination app: import a
supported source export, review the plan, apply it, and use Undo from the same
history when needed. An agent may also bring data in another way the product
supports, keeping its migrations and data rules.

## Two homepages

An installed instance serves the Lobby at `/` and answers `GET /setup/state`.
The seed's run site (`run-<seed>.com`) is built by `rer build --site`, previewed
as `RER_SITE` by `rer dev` and published by `rer deploy --site`.
`HOMEPAGE-VARIANTS.md` says what each seed changes; never redraw an
owner-approved homepage.

## Base and editions

Base provides reusable source, a runnable reference and an edition-authoring
path. An edition owns the full application experience and integrates the source
it chooses; composition makes a complete runnable edition from authoring input,
and the RER command path runs only from that checkout. Use the schema the tooling you run implements; do not invent fields.

## Work from the product

Decide the intended journeys and interface first, then build the domain and
modules that deliver them. Preserve recorded requirements.

A change that ships or alters a contract clause updates its row in
`CONTRACT.md`'s Status table in the same change, then runs
`node src/base/contract-docs.mjs write`, its `check`, and `rer check`. The
re-lock command runs last: `node scripts/edition-authoring/cli.mjs lock` (or
`pnpm run source:lock`), then `pnpm run source:check`; commit the lock with the
files it lists.

```text
Lander-Regenerate: node src/base/contract-docs.mjs write
Lander-Regenerate: node scripts/edition-authoring/cli.mjs lock
```

No mock application code or production fallbacks. Remove deprecated code and
keep files small. Owners may edit every installed source file; preserve
owner-local paths such as `src/ext/`, `.seed/`, `migrations/ext/` and
`tests/local/` when integrating updates.

## Stack and runtime

The maintained default is TypeScript, Hono, Vite + React + TanStack Start,
TanStack Router, `shadcn/ui` + Tailwind, and Drizzle on D1, in one Cloudflare
Worker. Before migrating an existing app, follow the
[TanStack Start recipe](https://github.com/runeditrun/base/blob/main/TANSTACK-START-MIGRATION.md).
`/` is the public front door, `/app` the session-protected operator app, and
`/signin` sign-in; declare sessionless paths in `seed.json → deploy.publicPaths`.
Check native sessions in every private server function and keep server code and
secrets out of browser bundles. No telemetry, phone-home or kill switch.

## Guarantees and data

`BASELINE.md` records shared security, privacy and operational requirements. A
deliberate change names the affected clause IDs and has owner authority and
replacement tests. Reserve `BASE-` for the baseline and never reuse a published
ID. Capabilities map to contract clauses in `seed.json`; declare non-goals,
externals, limits and costs truthfully.

Only repositories access the database. Preserve applied migration history; core
schema changes are new forward migrations with tested transition and recovery.

## Verification and distribution

Verify the assembled artifact: clean install, real local runtime, integrated
journeys, migrations, build and the deployment path claimed for the release.
Record guarantee, extension and migration changes and verification evidence in
`RELEASE.json`. Generate the edition's owner `AGENTS.md` from its actual purpose,
paths and commands. Never replace the owner's fork with a freshly generated
artifact.

## The owner's alone

Provider sign-ins, payments, and changes to recorded requirements.
