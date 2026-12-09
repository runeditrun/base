# Base

Base is the source and authoring repository for Run Edit Run seeds: reusable
source, tools for editions, and the maintained reference app in `default-seed`.
It is an optional path; RER can manage software written without it.

## Launch for review

To launch, run or review Base, run these two lines from the repository root
(the second with the version the first prints):

```sh
npm view @runeditrun/rer time dist-tags --json | node -e 'const p=JSON.parse(require("fs").readFileSync(0)),t=p.time,l=t[p["dist-tags"].latest];console.log(Object.keys(t).filter(v=>/^\d+\.\d+\.\d+$/.test(v)&&t[v]<=l&&Date.now()-Date.parse(t[v])>=6e5).sort((a,b)=>t[a]<t[b]?-1:1).pop())'
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev --cwd default-seed
```

It installs and sets up a fresh checkout by itself; a first launch can take
several minutes, and running it again resumes. Give the owner the `RER_READY`
address and the `RER_OPEN` link. `RER_OPEN` is a sign-in credential for the
owner only. Stop with `rer dev --stop --cwd default-seed`.

Every `rer` in this file means `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION`,
run from the project folder with Node 22 or later. `VERSION` is the one version
the first line prints (the newest npm has listed for 10 minutes); use it for the
whole session.

## Run it locally

For a real owner, from `default-seed`:

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Use the owner's mailbox from the company records. `rer dev --as THEIR_EMAIL`
signs in an invited member. The other verbs are `rer verify`, `rer reset --yes`
(destroys local data), `rer deploy` and `rer describe` (lists every verb, flag
and effect). `rer export --output FILE` and `rer import --input FILE` save and
restore an installation archive into an empty destination; records come in
through the signed-in import door at `/app/import`.

For a deployed tool: `rer signin` prints the owner's one-time link, `rer signin
--as operator` a link for the member account rer keeps for agents, and `rer
signin --mail` asks the tool to send the owner's sign-in mail.

## Working in Base

Target `main` with pull requests. On a clean Ubuntu/Debian machine, run
`bash scripts/agent-bootstrap.sh && pnpm verify` from the root (it needs root or
passwordless sudo). CI counts tests against the cap in `test-budget.json`:
replace or delete a test before adding one. Publication checks need Gitleaks
8.30.1 (`bash scripts/install-gitleaks.sh`).

Read `README.md` and the relevant guide. Editions own their source, selected
graph and releases; `edition-authoring/README.md` is that protocol. Beacon and
HappyToHelp are edition-owned; do not regenerate them from family source.

Choose boundaries that reduce total implementation and maintenance work. Deep
source, schema, UI and infrastructure changes are normal. Preserve recorded owner
requirements, applicable guarantees and applied migration history. Report
uncovered guarantees honestly; passing Base tests does not prove an edition's
integrated behaviour.

## The owner's alone

Provider sign-ins, payments, and approving changes to recorded requirements.
