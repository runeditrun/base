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

Never install `rer` or change PATH for this. Every `rer` in this file means
`npx -y --cache .rer-home/npm @runeditrun/rer@VERSION`, run from the project folder (Node 22 or later;
with none, that is your first fix), so `rer dev` is that line followed by `dev`.
`VERSION` is one rer version for the whole session: the newest npm has listed for at least
10 minutes (for minutes after each publish, `@latest` can name a version npm cannot install yet).
Print it once with the first line of the launch block and write that number into every
command, as rer's own messages do.
A person who wants a bare `rer` can run `npx -y @runeditrun/rer cli install` themselves.

## Set up for a company

To set this seed up for a company (its name, brand and data, a deploy to its own
Cloudflare account, or a connection to the company's own agent), do not use the
review launch above. Follow
[github.com/runeditrun/agent-harness](https://github.com/runeditrun/agent-harness):
its `README.md`, then `skills/bring-it-up`. There, asking the owner for the
company's name and details is right.

## Run it locally

Base and its maintained seed stack are optional ways to build and operate a
product; every first-party seed uses the RER command path shown here.
These instructions describe that path in a composed, runnable edition. Family
authoring input becomes runnable only after edition composition. Independently
authored projects may keep their own supported operations and integration.
`rer` runs each verb with the rer version this checkout pins.

To install for a real owner instead of a review launch, run the verbs yourself:

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Commands that run project work select the exact Node version declared by the
project. They use an exact matching installed runtime or a checksum-verified
copy cached at `~/.rer/node/node-vVERSION-PLATFORM-ARCH/`; when needed on
supported platforms, the runner downloads the official Node release and checks
its SHA-256 against `SHASUMS256.txt`. Set `RER_NODE_AUTO=0` to disable automatic
selection. One fetch of a release runs at a time: sibling checkouts and commands
that need it wait and then use its verified copy. If selection is disabled or
the fetch fails, the message says what to do next. Run the project's own pnpm
commands as `rer pnpm ARGS` (a pin update:
`rer pnpm add -D -E @runeditrun/rer@VERSION`): it uses the pnpm and Node the
project pins and the pnpm store its dependencies link from.

A pin update also moves the vendored agent door. The pinned rer checks the door
against its own Base commit, so an older `src/modules/agent-door` copy fails
conformance (rer 0.2.144 and later refuse a copy older than Base d2b8df88 with
`BASE-AGENT-004.8.unbound`). After the pin update, refresh only that copy to the
Base commit behind the new pin:

```sh
git clone --filter=blob:none https://github.com/runeditrun/base.git ../base
rer refresh-base --ref "$(git -C ../base rev-parse 'rer-vVERSION^{commit}')" --base ../base --copy src/modules/agent-door
```

Every other Base copy and all seed-owned code stay as they are; refresh refuses
rather than overwrite a local edit or an applied migration. When the door needs
a newer file from another recorded copy, refresh names it: repeat with that
`--copy` added. When the move crosses a schema step, refresh stops and names the
migration the seed owes with its guide: add that SQL as a new numbered
migration, list any new table wherever the seed classifies its tables (erasure
or portability inventory), and repeat with the printed `--edition-migration`
consent. Then re-lock (below) and run `rer verify`.

Use the setup prompt instead of `--owner-email` when entering the real owner
mailbox. With dev identity, `dev` prints `RER_OPEN`: open it on this computer
and the app opens signed in as the owner at `/setup` (`dev --as PERSONA` or
`dev --as THEIR_EMAIL` on the running checkout signs in a persona or an invited
member instead; treat the line as a credential). Mail is
silently suppressed in local dev and demo.
An invited person chooses **Sign in as <name>** in operator access or at
`/signin` to open `/app` with their role. In a fresh local browser profile, open
`RER_OPEN` first to receive the checkout's key cookie. Until
first-run completion is stored durably, app routes return the signed-in owner
to `/setup`; a signed-out owner returns there after signing in. Once complete,
`/setup` opens the app or its settings. Stop `dev` with `rer dev --stop` or Ctrl-C, and stop `preview` with
`rer preview --stop` before build or verification.

Queue waits report immediately with a reason and numeric one-based position,
then refresh about every 15 seconds while waiting. Package mode has no queue
status verb. A vendored seed can inspect the live queue from its runnable root
with `node scripts/base-cli/modules/job-queue/cli.mjs status`.

```sh
rer verify
rer reset --yes
rer deploy
rer describe
```

To see a deployed install's signed-in pages without the owner, run
`rer signin --as operator --environment NAME` from the checkout that deployed it:
`RER_OPEN` carries a one-time link for a member account rer keeps for agents,
never the owner, so it opens past the owner's first run and leaves `/setup` to the owner.

To prove a deployed copy in seconds, run `rer smoke --environment NAME` from the
checkout that deployed it (add `--company-name NAME` to check the signed-out page).
It checks `/health` and the signed-out entry, then runs the core job this seed
declares in `OPERATIONS.json` `smoke` on a TEST record that it removes again. When
the core job changes, update the declaration in the same change.

To back up and restore this installation, use:

```sh
rer export --output exports/installation.rer
rer import --input exports/installation.rer --yes
```

These commands save and restore a supported installation archive. They do not
use the reviewed import door or provide its plan, reconciliation and Undo.
Archive restore requires an empty destination and explicit confirmation. Use
the signed-in import door when bringing records in.

Reset is destructive local cleanup. Archive restore needs an empty destination and
explicit confirmation. See `RUN-LOCALLY.md` for flags, state and deployment
requirements.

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

## Two homepages

An installed instance serves the Lobby at `/` (Sign in, or Finish setup before
the owner's claim) and answers `GET /setup/state`; the seed's run site
(`run-<seed>.com`) is its approved homepage with a **Run <Seed>** action, `/run`
and docs, built by `rer build --site`, previewed as `RER_SITE` by `rer dev` and
published by `rer deploy --site`. `HOMEPAGE-VARIANTS.md` says what each seed
changes; never redraw an owner-approved homepage for it.

## Base and the independent-project boundary

Base and its maintained seed stack are optional ways to create and operate a
product. Independently authored projects keep their own source, runtime, tools,
installer and provider choices.

Base provides reusable source, a runnable reference and an edition-authoring
path. A family holds source that its editions select. An edition owns the full
application experience and integrates the source it chooses. Composition makes
a complete runnable edition from authoring input; use the RER command path only
from that runnable checkout. Keep products editable and independent of
authoring repositories after composition.

Read the repository's `README.md`, `CONTRACT.md` and `HANDOVER.md`, relevant edition
briefs, and actual package and assembly configuration. Use the schema implemented
by the tooling you are running. Product manifests and assembly descriptions have
different responsibilities; do not invent accepted fields in either.

## Work from the product

A handler, registry or route table indexed by a request-derived name must use an own-property guard (`Object.hasOwn`) or a null-prototype/Map registry; inherited names (`constructor`, `__proto__`, `toString`) must answer 404/unknown.

Decide the intended journeys and interface first, then build the domain and
modules needed to deliver that complete product. Preserve recorded requirements,
including requirements intended for another edition. A family-wide incumbent
superset is not a prerequisite for shipping a useful edition.

A change that ships or alters a contract clause updates that clause's row in
`CONTRACT.md`'s Status table in the same PR. Follow the contract standard in
`SEED-COMMAND-CONTRACT.md` under "Contract status". Keep acceptance text and
status only in `CONTRACT.md`; never hand-edit `ACCEPTANCE.md`,
`docs/CLAIMS.md` or the generated Status summary rows. Run
`node src/base/contract-docs.mjs write` after every contract edit, then run
`node src/base/contract-docs.mjs check` and `rer check`. CI runs the generator's
`check` command. Keep the generator beside this edition's parser and use its
actual path if different. Report Core done and full-target done together.

Landers regenerate after a rebase, then refresh the edition source lock. When
producing an edition's guide, use its actual generator and lock paths; the lock
line applies when the edition carries that tool and lock:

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

Optimise total work, cost, elapsed time and owner attention to reach and keep the
accepted product as capable agent development approaches zero cost. Trust the
owner's agent to implement and maintain complex changes. Diagnose instructions,
context, schemas, normalisation, model choice and tools before imposing capability
limits. Fix the cause of an inadequate LLM result; never hide it with a semantic
fallback. Bound retries to transient transport failures.

No mock application code or production fallbacks. Mocks belong only in tests.
Remove deprecated code, keep files small and split by responsibility, and add
abstractions only for concrete needs. A compatibility shim for a released public
extension contract must name its removal version. Parallelise independent work;
migrations and ordered writes are not independent.

## Source and ownership

Base and families maintain reusable implementations; modules may live in an
edition, family, Base or independent repository. Choose placement for useful
maintenance, and keep the edition responsible for its complete experience.
Follow the repository's declared assembly mappings rather than maintaining another
copy of generated application source. Assembly must record its inputs, produce a
complete independent repository, and keep secrets and local resource IDs out of
the output. Do not regenerate over an owner's existing fork.

Owners may edit every installed source file, including base and domain core.
Owner-local conventions such as `src/ext/`, `.seed/`, `migrations/ext/` and
`tests/local/` can simplify common changes. Preserve these paths and customisations elsewhere when integrating updates.
These conventions never restrict the owner to them.
Published extension APIs may have supported import boundaries; coherent owner
changes can adapt the architecture itself.

## Stack and runtime

For this optional authoring path, the maintained default uses TypeScript, Hono and Hono RPC, Vite + React + TanStack Start, TanStack Router,
`shadcn/ui` + Tailwind, and Drizzle on D1. Owners may adapt this stack and infrastructure while verifying
applicable product guarantees. One Cloudflare Worker serves documents,
HTTP surfaces and event handlers; additional Workers need a concrete reason.
Before migrating an existing app, follow the
[TanStack Start recipe](https://github.com/runeditrun/base/blob/main/TANSTACK-START-MIGRATION.md).

The standard URLs are `/` for the owner's public front door, `/app` for the
session-protected operator app, and `/signin`. Declare sessionless paths in
`seed.json → deploy.publicPaths`; `/` matches exactly. Start renders React
documents, using server-function-backed loaders for current data and prerendering
only deployment-invariant pages. Preserve contract-owned Hono surfaces, including
APIs, auth, webhooks, feeds, widgets and authoritative R2 pages; dispatch them
before Start without consuming its `/_serverFn/` transport.

Check native sessions before private document reads and within every private
server function. Keep server code and secrets out of browser bundles. Unknown
documents and missing assets return real 404s. Hydrated React navigation must
avoid new document requests. Preserve Queue, Cron and other Worker event exports.

Use R2, Queues, Cron, Workflows, Durable Objects and KV for demonstrated needs.
Handlers are stateless; memory and KV are caches, not authoritative data. Isolate
bindings and declared external services in platform adapters. Native session auth
is the default. Do not introduce a hosted service where owned primitives suffice.
No telemetry, phone-home or kill switch.

## Guarantees and data

`BASELINE.md` records shared security, privacy and operational requirements. It
remains editable: deliberate changes must identify affected clause IDs, preserve
recorded owner requirements, and document owner-authorized replacement guarantees
and tests, including changed security consequences. Shared domain guarantees
belong with their family or module. The
edition contract identifies selected capabilities and verifies their integrated
behaviour. An omitted capability is not promised or reported as verified.

Use stable clause IDs and tagged tests. Reserve `BASE-` for the baseline and never
reuse published IDs. Product supersession explicitly names the baseline ID and
has its own test. Deliberate changes to requirements need recorded owner authority
and appropriate replacement verification. Existing authorization is sufficient;
ordinary fixes that meet the requirements need no additional acknowledgement.
Use any override fields only where the edition actually implements them. Report satisfied,
intentionally overridden, broken and uncovered guarantees honestly, using the
reporting actually implemented. An untested clause is not release evidence.

Capabilities map to contract clauses in `seed.json`. Declare non-goals, externals,
configuration, public paths, supported extension IDs, limits and costs truthfully.
Distinguish estimates from measurements. Incumbent replacement claims require
research and importer clauses tested against real incumbent exports.

Routes validate inputs at trust boundaries and call services; services apply
product decisions and call repositories. Only repositories access the database.
Use semantic operations, idempotent queue and webhook handlers, and visible job
failure. Published extension IDs are versioned; changing their meaning requires
a new version and release entry. Add policies, events, slots or adapters where
they save real work, without quotas or mandatory extension machinery.

Preserve applied migration history. Core schema changes are normal: add suitable
forward migrations and verify transition and recovery for existing data.
Provision resources by deterministic name with find-or-create behaviour, generate
configuration, and retain installation values outside upstream source. Declare
required secrets and identify missing configuration without fabricating behaviour.

## Verification and distribution

Document the exact install, local run, verify, provision, deploy and data
export and import commands implemented by each edition. Use the declared
`rer setup` command to provision a first-party seed. Do not
promise deploy-on-push, PR previews, account-free provider
behaviour or sample-data loading unless those paths are implemented and checked.
Missing release capabilities belong in the handover.

Verify the assembled artifact, not just its input repositories: clean installation,
real local runtime, integrated journeys, applicable contracts and baseline tests,
migrations, build and the deployment path claimed for that release. Exercise data
export and restore before claiming portability. A preview proves only what ran
there; compilation or the base reference alone is not edition acceptance.

Record guarantee changes by ID, consumer guidance changes, extension changes,
migrations, breaking changes and verification evidence in `RELEASE.json` using
its actual schema. Update instructions describe what to preserve and check; the
owner's agent chooses merge, rebase, reapplication or rewriting. Prepare updates
away from the live installation, verify recorded intent, and never replace the
owner's fork with a fresh generated artifact.

Generate the edition's owner `AGENTS.md` from its actual purpose, paths, commands
and readiness. No author placeholders or fictional tooling may ship. Preserve
the author repositories, check the generated owner guide, refresh key screenshots,
and leave an accurate handover. Commit, publish and deploy within session authority.

Roll useful edition mechanisms and regression tests into maintained shared source
when they save work elsewhere. Verify adoption against each edition’s requirements;
a deep local variant can still adopt or adapt later upstream improvements.
