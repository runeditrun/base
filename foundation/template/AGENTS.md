# {{name}}: agent instructions

{{name}} is a Run Edit Run seed (`{{repository}}`, run site `{{domain}}`): an app that
runs as it is and that a coding agent changes to fit a company. Any part of it (UI,
logic, schema, infrastructure) may be changed for the company that runs it.

## Launch for review

When asked to launch, run or review this app as it is (a local look; nothing is
being set up for a company), run this one line from the checkout root and
nothing else:

```sh
npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev
```

- It installs and sets up a fresh checkout by itself and prints progress; a
  first launch can take several minutes. Give the shell tool at least 10
  minutes. If the tool times out, run the same `rer dev` again: it resumes.
- Never run install, setup, reset or deploy for a review launch, and never ask
  for an email, port, password or answers file. These rules cover review
  launches only, not setting the seed up for a company (below).
- Give the owner the `RER_READY` address and the `RER_OPEN` link, and ask
  nothing. `RER_OPEN` is a credential: share it only with the owner, in this
  chat.
- Stop the app with `rer dev --stop`. If a start is refused, the message names
  the cause and the next command: run that command.

`PIN` is the exact `@runeditrun/rer` version this checkout's `package.json` pins
in `devDependencies`. Print it once with
`node -p "require('./package.json').devDependencies['@runeditrun/rer']"` and
write that number in place of `PIN`; rer's own messages print the same form.
Every `rer VERB` in this file means
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`, run from the checkout
root (Node 22 or later; with none, that is your first fix). Never use a bare
`rer` from PATH for this checkout: an older global `rer` can win there. Never
install `rer` or change PATH for this. A checkout whose `package.json` has no
such pin carries its own copy of rer, which any launcher version runs.

## Run it locally

To install for a real owner instead of a review launch, run the verbs yourself
from the checkout root, in this order:

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

`rer dev` checks the owner sign-in in headless Chromium before it prints
`RER_OPEN`, and the browser tests run in Chromium. Both use this checkout's own
Playwright (`@playwright/test` in `package.json`) and the Chromium revision it
pins. `rer dev` downloads that browser on first need, which can take several
minutes; to fetch it ahead (a new machine, or after the Playwright pin changes),
run this after `rer install`:

```sh
node node_modules/@playwright/test/cli.js install chromium
```

If `NODE_PATH` names a global Playwright (some cloud images set one), run these
commands with `NODE_PATH` unset so nothing outside the checkout is picked up.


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
`dev --as PERSONA` starts as a persona or signed out;
`dev --as THEIR_EMAIL` signs in an invited member on the running checkout. Development and demo mail is silently suppressed.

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

Use the owner's mailbox from the company records in a private answers file or with `--owner-email`. Open the `RER_OPEN` URL printed by `dev` on this computer; the app opens
signed in as the owner; `dev --as THEIR_EMAIL` signs in an invited member on the running checkout. No external
email is sent in development or demo mode. Stop `dev` with
`rer dev --stop` or Ctrl-C, and stop `preview` with
`rer preview --stop` before build or verification.

In dev and demo, invite a person and choose **Sign in as <name>** in operator
access or at `/signin`. The same one-click entry opens `/app` with their assigned
role. Each local browser profile first opens `RER_OPEN` for the checkout key
cookie. Mail is silently suppressed; there is no email-reading step.

```sh
rer build
rer reset --yes
rer deploy
rer describe
```

Before a deploy, run the tests of the files you touched and `rer build`; add
`rer deploy --dry-run` to validate the real target. `rer verify` is the whole
suite and runs in CI, so do not run it locally before a deploy.

To back up and restore this installation, use:

```sh
rer export --output exports/installation.rer
rer import --input exports/installation.rer
```

These commands save and restore a supported installation archive. They do not
use the reviewed import door or provide its plan, reconciliation and Undo.
Archive restore requires an empty destination. Use
the signed-in import door when bringing records in.

Reset removes declared local data and settings. Archive restore requires an empty
destination. Read `RUN-LOCALLY.md` for supported
flags, private state, deployment inputs and remote limitations.

`pnpm typecheck` and `rer verify` (CI's whole suite) use checkout-local, gitignored
`.cache/typecheck.tsbuildinfo`; deleting it forces a full check, while
`rer build` builds the real Worker and assets.

## Adapt, update and move data

Changing this seed for a company, taking a newer release into a changed copy and
taking data out and back each have one procedure in
[runeditrun/agent-harness](https://github.com/runeditrun/agent-harness). Follow
it instead of writing your own:

- Adapt it (name, brand, fields, rules, pages, mail):
  [make-it-fit](https://github.com/runeditrun/agent-harness/blob/main/skills/make-it-fit/SKILL.md).
- Take a newer release into a changed copy:
  [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md).
  It merges the release tag (never `git pull` onto changed work), keeps the
  release's side of its release record, regenerates the locks and rehearses the
  migrations on a restored copy before the real one.
- Back up, restore or move the data:
  [backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).
  Archives go in `exports/` (git ignores it and `*.rer`) or outside the
  checkout, never in a tracked folder.
<!-- if docs/site.json -->
- A new Markdown file (an example's README too) is published only when
  `docs/site.json` lists it: add it there as a page or to its GitHub-only list,
  or the docs build refuses, naming the file.
<!-- end if -->

## Set up for a company

To set this seed up for a company (its name, brand and data, a deploy to its own
Cloudflare account, or a connection to the company's own agent), do not use the
review launch above. Follow
[github.com/runeditrun/agent-harness](https://github.com/runeditrun/agent-harness):
its [README](https://github.com/runeditrun/agent-harness#readme), then
[bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md).
Use the company records and approved tool access to complete setup, import its data and people, and verify the owner can sign in. Apply any review rules the company configured. The owner handles personal provider authentication and payments.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on {{name}}

For a product that offers data move-in, sign in as the owner and use its import
screen. First step: open this path on the destination app:

```text
/app/import
```

Import a supported source export using the authorized session. Choose the preview if the company wants to review the plan before applying it. Reconcile the result against native data;
use Undo from the same history when needed. Base's reference accepts people JSON
here, not installation `.rer` archives. Editions adopt this same door
with their own supported readers and native adapters.

This technical foundation has no product import screen or product data yet.
When adding data move-in, mount the shared door and build `/app/import` before
publishing that workflow; do not add a separate importer. Follow Base's
[door adoption guide](https://github.com/runeditrun/base/blob/main/modules/import-kit/src/door/ADOPTING.md).

Choose and verify the edition UX before adding product functionality. This
source includes minimal real owner and operator auth, D1 and silent development
mail suppression. It has no product domain or background jobs.

A change that ships or alters a contract clause updates that clause's row in
`CONTRACT.md`'s Status table in the same PR. Follow the contract standard in
`SEED-COMMAND-CONTRACT.md` under "Contract status". Keep acceptance text and
status only in `CONTRACT.md`; never hand-edit `ACCEPTANCE.md`,
`docs/CLAIMS.md` or the generated Status summary rows. Run
`node src/base/contract-docs.mjs write` after each contract edit, then run
`node src/base/contract-docs.mjs check` and `rer check`. CI runs the generator's
`check` command. Report Core done and full-target done together. Read
`src/base/CONTRACT-DOCS.md` for the format, provenance and generation commands.

Foundation initialization stamps the judged commit and date consistently in
the contract and generated documents. In an edition that carries the
edition-authoring tool and source lock, regenerate after contract edits before
running its lock command. Landers apply these commands in order; the lock line
applies when that tool and lock are present:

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

When adding private HTTP routes or Start functions, reuse native sessions and
enforce authorization in every server function handler, including direct
transport calls; route guards alone are insufficient. Use server-only modules
and dynamic imports inside `createServerFn` handlers so secrets never enter the
client. Consult the pinned Base migration recipe and default-seed reference and
run equivalent direct unauthenticated transport checks.

A handler, registry or route table indexed by a request-derived name must use an own-property guard (`Object.hasOwn`) or a null-prototype/Map registry; inherited names (`constructor`, `__proto__`, `toString`) must answer 404/unknown.

Keep actual Queue and Cron handlers and named Worker exports in `src/server.ts`
when adding those capabilities. The dispatcher only selects HTTP ownership; it
does not authenticate or catch failures.

`setup` builds, applies declared migrations, prepares the explicit first
owner and stops its temporary Worker. `dev`
serves actual Vite HMR with the same auth and data. Managed foreground servers
remain active in their first invocation; compatible repeated invocations reuse
the server and exit. Stop before build or verification.

`deploy --dry-run` validates and builds locally, then reads target secret bindings without provider writes. Real
owner-account deploy applies declared D1 migrations and checks health. Local
validation does not establish provider acceptance or remote health.
Mail settings (mail.sender's answer or the company's own provider) go only in an
owned mode-0600 `--env-file`, never in `deploy.json`: see "Where mail settings
go" in `OPERATIONS.md`.

Read `ONBOARDING.md` before changing the edition-owned answer manifest, branding
or installer adapter. Every signed-in surface (header wordmark, navigation and
accessible labels, page and browser titles, staff mail subjects) reads the name
from `src/branding.json`, the file `rer setup` writes, as sign-in does; never
write the product name into the shell. Mark the wordmark text `data-rer-name` so
dev and demo keep their suffix, and let a long company name wrap at 390 px.
`src/branding.json` is the one branding source for the shell, sign-in, mail and
the Lobby: colour comes from `var(--rer-accent)` (the root route sets it to the
setup colour after the theme; never declare it in a stylesheet or write a hex
in its place), and customer-facing lines come from its `wording` (`lobby`,
`signIn`, `mail`), never a literal. `node scripts/edition-authoring/brand-literals.mjs`
lists each place that still writes the seed's own name or default colour on those
surfaces; `lock` and `refresh-base` print the same list. Keep `rer-setup.json` as the single setup manifest and
preserve the shared RER command path. The owner may change any source, core
schema, UI, framework or infrastructure. Preserve owner requirements and
applied migration history; choose any integration method and verify the result.
Roll useful implementations and tests into shared source where that supports
their maintenance.
