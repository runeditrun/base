# Agent instructions

This repository is a complete product you can run as it is or change to fit. Start with
"Launch for review" below to see it running; `CONTRACT.md` says what the product does and `HANDOVER.md` where its
work stands. Any part of it (UI, logic, schema, infrastructure) may be changed for the company that runs it.

## Launch for review

When asked to launch, run or review this app as it is (a local look; nothing is
being set up for a company), run these two lines from the checkout root
(the second with the version the first prints) and nothing else:

```sh
npm view @runeditrun/rer time dist-tags --json | node -e 'const p=JSON.parse(require("fs").readFileSync(0)),t=p.time,l=t[p["dist-tags"].latest];console.log(Object.keys(t).filter(v=>/^\d+\.\d+\.\d+$/.test(v)&&t[v]<=l&&Date.now()-Date.parse(t[v])>=6e5).sort((a,b)=>t[a]<t[b]?-1:1).pop())'
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev
```

- It installs and sets up a fresh checkout by itself and prints progress; a
  first launch can take several minutes. Give the shell tool at least 10
  minutes. If the tool times out, run the same `rer dev` again: it resumes.
- Never run install, setup, reset or deploy for a review launch, and never ask
  for an email, port, password or answers file. These rules cover review
  launches only, not setting the seed up for a company (next section).
- Give the owner the `RER_READY` address and the `RER_OPEN` link, and ask
  nothing. `RER_OPEN` is a credential: share it only with the owner, in this
  chat. Independently authored apps use their own declared sign-in flow.
- Stop the app with `rer dev --stop`. If a start is refused, the message names
  the cause and the next command: run that command.

Use Node 22 or later. The review launch and its stop command use the
`VERSION` selected above. That picker allows 10 minutes for a newly published
package to become installable. For the company setup, update and backup
commands below, use `npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`
from the checkout root, with the exact `PIN` in that checkout's `package.json`.
If the seed vendors the launcher, use `node scripts/rer.mjs VERB`.

## Set up for a company

Start from a fresh checkout of the chosen public release. Read `rer-setup.json`
and the seed's setup notes. Fill in the declared answers from approved company
records, including the owner's mailbox, and use the seed's defaults where
appropriate. Keep the JSON answers file outside the checkout with mode 0600.
Let rer generate fields the manifest marks as generated.

```sh
rer install
rer setup --answers PATH --non-interactive
rer dev
```

Check the local owner session using `RER_OPEN` and complete the seed's
first-run setup and initial content from the approved answers. Share
`RER_READY` and the verified handover steps with the owner. Share `RER_OPEN`
only privately with the owner. Keep private answers, credentials and links
out of Git and logs. Check source changes from setup for approved public
branding and content. Obtain owner approval before connecting live accounts,
granting agent access, sending real messages, incurring charges or deploying.

## Run it locally

Before installing for a company, check `regionalSetup` in `seed.json` for the
supported address countries, workspace currencies, tax profiles and limits.
Set the country, address region, currency and tax profile from the company records and report the defaults you use.
Follow its `path` for in-app settings or supply the declared `rer-setup.json`
fields with `rer setup --answers`. Seek an adaptation when the required
configuration falls outside the declaration. Check with the seed when its
regional support is undeclared.

Commands that run project work select the exact Node version declared by the
project. They use an exact matching installed runtime or a checksum-verified
copy cached at `~/.rer/node/node-vVERSION-PLATFORM-ARCH/`; when needed on
supported platforms, the runner retrieves the official Node release and checks
its SHA-256 against `SHASUMS256.txt`. It does not change global Node installations.
Set `RER_NODE_AUTO=0` to disable automatic selection. One fetch of a release
runs at a time: sibling checkouts and commands that need it wait and then use
its verified copy. If selection is disabled or the fetch fails, the message says
what to do next. Run the project's own pnpm commands as `rer pnpm ARGS` (a pin
update: `rer pnpm add -D -E @runeditrun/rer@VERSION`): it uses the pnpm and Node
the project pins and the pnpm store its dependencies link from.
Help, check, describe, doctor and stop do not select or acquire Node.

After `RER_READY`, `dev` prints `RER_SIGNED_IN EMAIL` and `RER_OPEN URL`.
Open the private link on this computer to enter the app as the designated owner.
Base records first-run completion when it claims the owner. Set `RER_REVIEW_FIRST_RUN=1` before setup if the company wants to review the owner profile. Complete any edition-specific setup with the company's answers before handover.
`dev --as PERSONA` starts as a persona or signed out, and
`dev --as THEIR_EMAIL` signs in an invited member on the running checkout. Local dev and demo silently suppress mail.

The saved local port is used; a first setup saves the first free port from 8787. Explicit ports are decimal
integers from 1 through 65535 and must be free; a busy requested port fails
instead of silently moving. Only `127.0.0.1`, `localhost` and `::1` are allowed.
Dev applies the selected host and port to both the listener and runtime bindings;
readiness is bounded and failure stops the owned processes.

Missing non-interactive setup answers exit 3 and name the manifest fields.
Read `rer-setup.json` and pass a private, mode-0600 JSON object keyed by those
names using `rer setup --answers PATH --non-interactive`,
for example `{"OWNER_EMAIL":"owner@example.com"}`. Secret values stay in
private inputs and never go in command arguments. A setup rerun with the saved
owner and origin preserves the existing owner, data and exact private settings.
Conflicting saved identity or origin reports an actionable recovery path.
Review reset's exact removal inventory before confirmation. If data must be
kept, back up this installation first; restore that archive
only into an empty destination.

Queue waits report immediately with a reason and numeric one-based position,
then refresh about every 15 seconds while waiting. From the runnable project
root, inspect the live queue with
`node scripts/base-cli/modules/job-queue/cli.mjs status`.

Stop `dev`
with `rer dev --stop` or Ctrl-C, and stop `preview` with
`rer preview --stop` before build or verification.

Choose the following optional operations as needed. Export any data you want
to keep before running reset. Reset is destructive local cleanup; `--yes`
confirms removal of declared local data and settings. Archive restore requires an empty
destination. Deploy is a separate, deliberate
deployment operation; run it only when you intend to deploy.

```sh
rer verify
rer reset --yes
rer deploy
rer describe
```

Run `rer describe` to inspect the supported flags and effects before using
other options.

## Take an update

Read the target tag's release notes (RELEASE.json and CHANGELOG.md in a
published seed) and confirm its provenance. Record the current
commit, back up the installation and rehearse restore as described below.
Commit the owner's source changes before creating a separate update worktree.
Replace `UPSTREAM_URL` with the seed's public Git URL and `vX.Y.Z`
with the exact seed release tag:

```sh
git worktree add -b review-update ../seed-update HEAD
cd ../seed-update
git fetch UPSTREAM_URL refs/tags/vX.Y.Z
git merge-base HEAD FETCH_HEAD && git merge FETCH_HEAD
```

Merge when the release and checkout share Git history. For a managed copy
with separate history, use its documented updater, or review the diff between
the previous and target release and apply it on the candidate. Preserve owner
changes and settings. Keep applied migration files byte-for-byte and add
schema changes in new numbered files. Rehearse a schema change by
restoring at the old revision first, then switching to the candidate in that
disposable checkout. Run the candidate's `rer install` and `rer setup` with
the same local owner and origin to apply pending migrations. Check the
restored data, sign-in, owner requirements and affected journeys. Stop the app,
refresh the edition source lock if present, then run `rer verify`. Keep the
pre-update source and tested backup together for rollback.

Once the owner approves the cutover, stop the app and take a fresh backup.
For a local install, return to the original checkout and run
`git merge --ff-only review-update`, then repeat the tested install, setup
and sign-in checks there. If the owner branch has changed, reconcile the
candidate and rehearse again. For hosted cutover, follow the seed's
deployment procedure with the approved environment and credentials.

A seed release may already carry its new rer pin. For a separate pin move
with recorded agent-door copies, use a public Base checkout. From the seed
root, run:

```sh
git clone https://github.com/runeditrun/base.git ../base
node ../base/foundation/pin-move.mjs --to VERSION
```

Use the target rer version for `VERSION`. Review the reported edition
migrations and pass `--edition-migration ID` for the ones the owner approves.
Run the seed's door tests. For an edition with a source lock, stage the
reviewed source changes and run `rer run source:lock` if declared, or use
the seed's documented lock command. Run its source check after locking.

## Back up and restore

Stop running dev and preview servers before taking a local backup.

```sh
rer export --output exports/before-change.rer
```

Keep the archive private, encrypted and separate from the installation.
Record its checksum, source revision and rer pin. For a restore drill, make
a separate empty checkout at the recorded revision. Use local-only setup
answers for the drill. Stage a mode-0600 copy of the archive under its
`exports/` and run:

```sh
rer install
rer import --input exports/before-change.rer --yes
rer setup --answers PATH --non-interactive
rer dev
```

Check records, attachments and owner access. Sessions and credentials stay
outside the archive. Before a real cutover, confirm how staff will receive
fresh invites and which provider connections and agent grants require
renewed approval. Keep private settings separately. If recovering an older
archive, follow the seed's erasure policy and use a later erasure journal
with `--journal` when available. Keep the live installation intact during
the drill.

Plain `rer export` backs up the local copy. For a hosted install, use the
seed's documented hosted backup and restore for the correct environment.
Run `rer describe` to inspect the seed's capabilities. Some seeds support
`rer export --target remote` through their adapter.
Verify coverage of databases, files and other durable data before relying
on a hosted backup. A database-only dump leaves object storage behind.

## Bring existing data in

One way in is the app's import screen: sign in as the owner and open this path on the destination app:

```text
/app/import
```

Upload a supported source export, review the plan and its differences, then
approve that exact plan to apply it. Reconcile the result against native data;
use Undo from the same history when needed. Base's reference accepts people JSON
here, not installation `.rer` archives. Editions adopt this same door
with their own supported readers and native adapters. An agent may also bring data in another way the product
supports, keeping its migrations and data rules.

## Working on this edition

This repository contains the editable source of the owner's product. Its purpose,
implemented scope and operating instructions are in `README.md`; current coverage
and remaining work are in `HANDOVER.md`. Read those documents, `CONTRACT.md`,
`BASELINE.md`, `seed.json`, and existing customisations before changing behaviour.
Read `.seed/intent.md` where present and treat its recorded owner requirements as
binding until the owner changes them.

## Work on the product

A handler, registry or route table indexed by a request-derived name must use an own-property guard (`Object.hasOwn`) or a null-prototype/Map registry; inherited names (`constructor`, `__proto__`, `toString`) must answer 404/unknown.

Follow this edition's README and RER command contract for installation, local
startup, verification, provisioning and deployment. Check required accounts,
credentials, bindings and migrations before running an operation. Use the
configured health endpoint and real application journeys to establish what works.

A change that ships or alters a contract clause updates that clause's row in
`CONTRACT.md`'s Status table in the same PR. Follow the contract standard in
`SEED-COMMAND-CONTRACT.md` under "Contract status". Keep acceptance text and
status only in `CONTRACT.md`; never hand-edit `ACCEPTANCE.md`,
`docs/CLAIMS.md` or the generated Status summary rows. Run
`node src/base/contract-docs.mjs write` after every contract edit, then run
`node src/base/contract-docs.mjs check` and `rer check`. CI runs the generator's
`check` command. Use the actual generator path when this edition keeps its
parser elsewhere. Report Core done and full-target done together.

Landers regenerate after a rebase, then refresh the edition source lock. Use
this edition's actual paths; the lock line applies when the edition carries
that tool and lock:

```text
Lander-Regenerate: node src/base/contract-docs.mjs write
Lander-Regenerate: node scripts/edition-authoring/cli.mjs lock
```

After any change, run the one re-lock command last, after every regenerate
command: `node scripts/edition-authoring/cli.mjs lock` (`pnpm run source:lock`
where the edition declares it). It takes new files without `git add`, refreshes
the digests in `rer-project.json` (a setup-manifest edit needs nothing else),
rewrites `sources.lock.json` and prints what it changed. Then run the source
check (`pnpm run source:check`) and commit the lock with the files it lists. Never
edit a digest or the lock by hand.

Do not infer provisioning from a command named `setup`, deployment from a push,
or previews from a pull request. Those behaviours require actual scripts or
workflows. Missing configuration must remain visible. Never invent working
providers, sample data, mock services or fallback application behaviour.

## Make it fit

The owner may edit all source, including base code, family domain, modules,
schema, application UI, framework, infrastructure, configuration and tests for
new owner requirements. This is a
complete repository; authoring repositories are not runtime services it needs.
Choose the coherent change that minimises total work, cost, elapsed time and
owner attention, including future verification and updates.

Use existing configuration or extension APIs where they help. Core changes are
fully legitimate. A custom field or category the business needs goes through
Base's custom-fields door (`modules/custom-fields/ADOPTING.md`): if this seed has
not adopted it, adopt it on the record types it belongs to by declaring them.
A field is finished only when its create and edit forms, list rows, search,
filters, CSV and JSON downloads and the archive round trip all carry it. Adding or removing capabilities requires handling their data,
dependencies and integrated journeys explicitly. Keep files small, remove dead
code, and preserve server-side authorisation and secret boundaries. Access data
through the product's repository layer and validate inputs at trust boundaries.
Declare new externals and isolate their integration. Preserve applied migration
history while changing core schema through tested forward migrations and recovery.

Record intentional departures in the edition’s existing requirements, divergence
or intent documents (`.seed/intent.md` is optional), with tests for the required behavior. Do not silently weaken a guarantee
or edit its upstream test to hide a regression. Use the edition's implemented
contract override mechanism with appropriate replacement verification. Record
owner-authorized changes to requirements, including any changed security
guarantees; existing authorization is sufficient. If tooling is missing, record the gap and
verify the intended behaviour directly without pretending an override passed.

Preserve owner-local paths such as `src/ext/`, `.seed/`, `migrations/ext/` and
`tests/local/` during updates, alongside customisations elsewhere. These are
conventions, not a general automatic-update guarantee or a limit on source edits.

## Verify and update

Run the edition's documented verification and exercise the affected journeys on
the real local app or a preview. Report uncovered or failing guarantees plainly.
A clean build or passing upstream tests alone does not prove owner intent survived.
No production mocks, hidden failures or semantic fallbacks.

The owner may keep and change the MIT source independently of management services.
Use documented, verified export and restore procedures for data portability;
do not promise a command or recovery capability that has not been implemented.

Roll useful edition mechanisms and regression tests into maintained shared source
when they save work elsewhere. Verify adoption against each edition’s requirements;
a deep local variant can still adopt or adapt later upstream improvements.
