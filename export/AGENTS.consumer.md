# Agent instructions

This repository is a complete product the company can run as it is or change to
fit. `CONTRACT.md` says what it does, `HANDOVER.md` where its work stands, and
`README.md` how it runs. Any part of it (UI, logic, schema, infrastructure) may
be changed for the company that runs it.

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
rer setup --answers PATH --non-interactive
rer dev
```

`PATH` is a private mode-0600 JSON object keyed by the fields in
`rer-setup.json`, for example `{"OWNER_EMAIL":"owner@example.com"}`;
`rer setup --owner-email EMAIL` also works. `regionalSetup` in `seed.json` lists
the supported countries, currencies and tax profiles. `RER_OPEN` from `rer dev`
opens the app signed in as the owner; `rer dev --as THEIR_EMAIL` signs in an
invited member. Local dev suppresses mail.

The other verbs are `rer verify`, `rer reset --yes` (destroys local data),
`rer deploy`, `rer smoke --environment NAME` (checks a deployed copy) and
`rer describe` (lists every verb, flag and effect). Deploy settings and secrets
go in a private `--env-file`. `rer export --output FILE` and `rer import --input
FILE` save and restore an installation archive into an empty destination. Run
the project's pnpm as `rer pnpm ARGS`.

## Bring existing data in

Sign in as the owner and open `/app/import` on the destination app: upload a
supported source export, review the plan, apply it, and use Undo from the same
history when needed. An agent may also bring data in another way the product
supports, keeping its migrations and data rules.

## Work on the product

Read `README.md`, `HANDOVER.md`, `CONTRACT.md`, `BASELINE.md`, `seed.json` and
`.seed/intent.md` where present; recorded owner requirements bind until the
owner changes them. Choose the coherent change that minimises total work, cost,
elapsed time and owner attention. Core changes are legitimate. A custom field
goes through Base's custom-fields door (`modules/custom-fields/ADOPTING.md`).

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

Keep server-side authorisation and secret boundaries, and access data through
the repository layer. Preserve applied migrations byte for byte; schema changes
go in new forward migrations. Preserve owner-local paths such as `src/ext/`,
`.seed/`, `migrations/ext/` and `tests/local/` during updates. Record intentional
departures from a guarantee with tests; never weaken a test to hide a
regression. No production mocks or fallback behaviour.

## Verify and update

Run the edition's verification and the affected journeys on the real app.
Report failing or uncovered guarantees plainly. Prepare an update away from the
live installation and never regenerate over the owner's fork. The owner may keep
and change the MIT source independently of management services.

## The owner's alone

Provider sign-ins, payments, and changes to recorded requirements.
