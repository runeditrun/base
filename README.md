# Seed foundations

To bring existing data into a seed, sign in as the owner and use its import
screen. First step: open this path on the destination app:

```text
/app/import
```

Import a supported source export using the authorized session. Choose the preview if the company wants to review the plan before applying it. Reconcile the result against native data;
use Undo from the same history when needed. Base's reference accepts people JSON
here, not installation `.rer` archives. Editions adopt this same door
with their own supported readers and native adapters.

Run Edit Run can manage independently authored software. This Base repository,
its maintained seed stack, onboarding, launcher and exporter are optional
convenience paths, not admission requirements for management. A product may
arrive with its own source, runtime, provider targets and operating commands;
the owner and agent declare the supported effects and verify the guarantees
that apply to that product.

Run Edit Run must earn its place when an owner's agent can build and maintain
software at near-zero development cost. The base reduces the total effort of
reaching and keeping the owner's desired product: refined behaviour, useful
reuse, straightforward deployment, and updates that preserve intent.

Verification (`verify` and `verify:*`) and release source commands wait before
starting a command when the machine's 1-minute load exceeds the existing job
queue `RER_JOBS_LOAD_THRESHOLD` (or `loadThreshold` in its config file). Original
CI callers and descendants sharing a live queue membership use the same load
admission without acquiring another slot. The wait is asynchronous and
cancellable; command-store cancellation and SIGINT/SIGTERM stop the wait before
a child starts. Normal queue admission retains its operational maximum wait.
Running units finish uninterrupted, with their existing deadlines and thresholds.
`VERIFY_STAGE ... seconds` measures wall duration including command-admission waits; it is not an enforced case deadline.
Fleet supervisors must replace external SIGSTOP/SIGCONT suspension with this
cooperative admission at command boundaries. The observed signal suspension was
external to Base; this mechanism does not guarantee arbitrary signal pauses are
safe, nor does it insert load waits into server spawn or readiness probes.

The maintained path is a complete edition with tested source selections, UI,
infrastructure, commands and guarantees. It should save implementation and
adaptation time. Base and headless families supply reusable source; shared
implementations may be substantial and modules may live in an edition, family,
Base or an independent repository. Placement is a maintenance choice.

Lily, Orbit, Lamp, Ferry, Beacon and HappyToHelp own their complete source,
component graph, integration and releases in their edition repositories.
First-party authors, owner forks and community publishers use the same
[edition authoring protocol](edition-authoring/README.md). Existing seeds adopt with
`rer adopt-edition` and refresh recorded copies with `rer refresh-base --ref FULL_COMMIT`;
see [the source authoring guide](export/EDITION-AUTHORING.md). Keep each edition's
source and release ownership explicit; do not regenerate an owner's existing
product from shared authoring input.

Owners can edit any source, core schema, UI, framework or infrastructure. Hooks
and configuration are conveniences. Their agents choose how to adopt, adapt or
rewrite upstream improvements while preserving owner requirements and applied
migration history. Useful edition discoveries should flow back into shared
implementations and tests, then be verified in other editions that adopt them.

- [Author instructions](AGENTS.md)
- [TanStack Start migration recipe](TANSTACK-START-MIGRATION.md)
- [Runnable reference](default-seed/README.md)
- [Start a family from committed Base source](foundation/README.md)
- [Standalone, agent-assisted onboarding](onboarding/README.md)
- [Start setup without a prior clone or fork](launcher/README.md)
- [Edition command and prerequisite inspection](operations/README.md)
- [First-release acceptance guidance](export/FIRST-RELEASE-ACCEPTANCE.md)
- [Committed edition assembly and commands](composition/README.md)
- [Canonical edition publication](authoring/README.md)
- [Shared SendGrid transport](modules/sendgrid-email/README.md)
- [Machine-wide heavy-job queue](modules/job-queue/README.md)
- [Source boundary checker](modules/boundary-checker/README.md)

- [Portable installation data](modules/portability/README.md)
- [No letters to a person who told any of the company's tools to stop](modules/company-stops/README.md)
- [Local browser review harness](modules/review-harness/README.md)
- [Reusable import validation and runtime](modules/import-kit/README.md)
- [One page before a company switches sending on](modules/switch-on-page/README.md)

New family work starts with `pnpm foundation --base-repo /path/to/base --ref <commit>
--output /tmp/new-family --family <family> --edition <edition> --repository <owner/repo>`.
It creates a minimal technical foundation, with pinned source provenance, that
uses the ordinary committed edition exporter. It is a buildable starting point;
the edition's useful product purpose, interface and guarantees still need to be
implemented. Existing editions retain their own Worker wiring until a shared
implementation fits their tested behaviour.

This repository contains an optional reference runtime, shared source and document templates,
manifest/release schemas, edition-owned authoring tools and the family exporter.
The foundation command creates a family authoring tree; it does not convert an
existing edition. See [the exporter guide](composition/README.md) for its exact
committed-input workflow. The Verify workflow also runs `pnpm typecheck:modules`
with strict unused-local, unused-parameter and switch-fallthrough checks over
all reusable module TypeScript, excluding Base's tests and proof programs.
The egress Worker uses its own Worker-only type environment in that same step.
`pnpm verify` checks schemas, source
integrity, export safety, deployment helpers, foundation assembly, operation
inspection and the runtime reference. These checks do not certify every edition's
product contract or deployment.

On a shared runner, `RER_VERIFY_WORKERS=1 pnpm verify` limits this verification job to one stage at a time. The optional limit must be a positive integer; invalid values fail before any stage starts. Values above the automatically calculated concurrency are capped at that default (at most four stages). Unset it to keep automatic concurrency. This runs all the same stages and retains their load and disk guards; it does not waive CI checks or limit other jobs on the machine.

Default-seed and exported foundation typechecks in `verify` use checkout-local, gitignored `.cache/typecheck.tsbuildinfo` in each package; deleting it forces a full check, while `build` still builds the real Worker and assets.

## Run the default reference locally

With Node 22 or later, run `rer` through npx: nothing is installed and PATH is
untouched. From the Base root, one command launches the maintained reference
seed: it installs dependencies, sets up a local owner on a free port, starts the
app and prints `RER_READY` and a sign-in link:

```sh
npm view @runeditrun/rer time dist-tags --json | node -e 'const p=JSON.parse(require("fs").readFileSync(0)),t=p.time,l=t[p["dist-tags"].latest];console.log(Object.keys(t).filter(v=>/^\d+\.\d+\.\d+$/.test(v)&&t[v]<=l&&Date.now()-Date.parse(t[v])>=6e5).sort((a,b)=>t[a]<t[b]?-1:1).pop())'
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev --cwd default-seed
```

`VERSION` is one rer version for the whole session: the newest npm has listed for at least
10 minutes (for minutes after each publish, `@latest` can name a version npm cannot install yet).
Print it once with the first line above and write that number into every command, as rer's own
messages do.

Without Node, the installer script (`curl -fsSL https://runeditrun.com/install.sh | sh`)
brings its own. A person who wants a bare `rer` can run
`npx -y @runeditrun/rer cli install`.

Downloaded JavaScript tools can use the installed runtime too. From the folder
containing the download, run `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION run --script ./tool.mjs` and
append the tool's arguments. For the Oncall PagerDuty exporter, from Downloads:

```sh
"$HOME/.local/bin/rer" run --script ./oncall-export.mjs pagerduty
```

This works outside a project and needs no `node` command on PATH. It uses the
Node running `rer`; package scripts (`rer run NAME`) use the project's pinned
Node and pnpm instead.

To install it for a real owner, run the verbs yourself in the seed:

```sh
cd default-seed
rer install
rer setup
rer dev
```

`rer` runs each verb with the rer version the seed pins: its `@runeditrun/rer`
devDependency in package mode, else its vendored `scripts/rer.mjs`.

Commands that run project work select the exact Node version declared by the
project. They use an exact matching installed runtime or a checksum-verified
copy cached at `~/.rer/node/node-vVERSION-PLATFORM-ARCH/`; when needed on
supported platforms, the runner retrieves the official Node release and checks
its SHA-256 against `SHASUMS256.txt`. It does not change global Node installations. Set
`RER_NODE_AUTO=0` to disable automatic selection. One fetch of a release runs at
a time: sibling checkouts and commands that need it wait and then use its
verified copy. If selection is disabled or the fetch fails, the message says
what to do next. Run the project's own pnpm commands as `rer pnpm ARGS` (a pin
update: `rer pnpm add -D -E @runeditrun/rer@VERSION`): it uses the pnpm and Node
the project pins and the pnpm store its dependencies link from.
Before a seed release, [take shared dependency patches alone](export/EDITION-AUTHORING.md#take-shared-dependency-patches-alone)
to keep the current rer pin and Base copies.
Help, check, describe, doctor and stop do not select or acquire Node.

After `RER_READY`, `dev` prints `RER_SIGNED_IN EMAIL` and `RER_OPEN URL`.
Open the private link on this computer to enter the app as the designated owner.
Base records first-run completion when it claims the owner. Set `RER_REVIEW_FIRST_RUN=1` before setup if the company wants to review the owner profile. Complete any edition-specific setup with the company's answers before handover.
`dev --as PERSONA` prints a link valid for 15 minutes on this checkout. It
signs in only as the selected account, or opens signed out with `--as signed-out`.
A seed whose dev layer predates such links gets the checkout-key link with `as=`
instead, and `dev` says so: that link can sign in as anyone, so keep it local.
To sign in as an invited member, run `dev --as THEIR_EMAIL` on the running
checkout: it prints that member's `RER_OPEN` link.

In dev and demo, invited people choose **Sign in as <name>** in operator access
or at `/signin` to open `/app` with their assigned role. A fresh local browser
profile opens the link printed by plain `rer dev` first for the checkout's key
cookie. Mail is silently
suppressed. `rer dev --as person@example.com` also opens an invited or active
person's account through the same one-click path.

The saved local port is used; a first setup saves the first free port from 8787. Explicit ports must be decimal
integers from 1 to 65535 and free; only `127.0.0.1`, `localhost` and `::1` are
allowed. Startup reports a conflict instead of drifting to another port. Dev
applies the selected host and port to the listener and runtime bindings;
readiness is bounded and failure stops the owned processes. A setup rerun for
the saved owner and origin keeps existing data and exact private settings. If non-interactive setup exits 3, its error names the missing
manifest fields; a private mode-0600 `--answers` file is a JSON object keyed by
those names, for example `{"OWNER_EMAIL":"owner@example.com"}`. Keep secrets
in their declared private inputs, not command arguments. Follow the recovery
instruction for an identity conflict, and export data before a confirmed reset
if it should be restored.

The public runner also exposes these operations:

| Operation | Command |
| --- | --- |
| Verify | `rer verify` |
| Reset local state | `rer reset --yes --non-interactive` |
| Back up this installation | `rer export --output exports/installation.rer` |
| Restore this installation into an empty destination | `rer import --input exports/installation.rer --non-interactive` |
| Build and validate a local deploy plan | `rer deploy --dry-run` |
| Inspect supported commands and effects | `rer describe` |

Review the inventory before `rer reset --yes`. The archive commands above are
how to back up and restore this installation, separate from bringing records
in through the reviewed import door. Preserve a backup before a reset if domain
data should be restored; archive restore requires an empty destination and has
no door plan or Undo. An application dry run builds and validates locally and prints target names,
bindings and migration names. It needs no Cloudflare credentials, makes no
Cloudflare requests and changes nothing remotely. A real deploy checks target
secrets, permissions and remote readiness. See
[run it on your computer](export/RUN-LOCALLY.md) for transfer and recovery
steps, bounded local ports, queued-work progress and the runnable queue-status
command. Bounded waits immediately explain the reason and numeric one-based
queue position and refresh about every 15 seconds; after entering
`default-seed`, inspect the live queue with
`node scripts/base-cli/modules/job-queue/cli.mjs status`.

## Shared setup and authoring

Every first-party seed uses the maintained `rer` command path.
`install` prepares locked dependencies; `setup` reads the single root
`rer-setup.json` manifest, validates answers and delegates real build,
migrations, owner and sign-in work to the seed's declared adapter. Owner choices
remain authoritative, private inputs stay out of command arguments and logs, and
local dev opens automatically through `RER_OPEN`. HappyToHelp and Slate
retain their approved auth overrides. The [local operations guide](export/RUN-LOCALLY.md)
and [command contract](export/SEED-COMMAND-CONTRACT.md) define the current
commands, flags, state and safety requirements. Every seed has two homepages:
the installed Lobby and the static run site; the
[seed adoption note](export/HOMEPAGE-VARIANTS.md) says what each seed changes.

Authoring 1.1.0 supplies changed-input diagnostics, verified baseline extraction,
mapped incoming-source comparison and portable source-release receipts. See
[the command guide](edition-authoring/README.md). The selected shared
[owner migration mechanism](deployment/OWNER-MIGRATIONS.md) powers Lily and Lamp
while each edition retains its SQL directory and migration ledger. The
[SendGrid module](modules/sendgrid-email/README.md) exposes the actual wire
serializer and nullable provider receipt, with uncertain outcomes kept explicit.

## Public commands

The shared `rer` dispatcher provides install, setup, dev, preview, build, verify, reset, deploy, export, import, doctor, describe and check; release keeps its existing producer and flags. This maintained path is required for every first-party seed. See [run it on your computer](export/RUN-LOCALLY.md) for exact flags, Node 22.20.0/pnpm 10.12.4 pins, readiness/sign-in lines, JSON, exits and the independent-project boundary. Local transfer covers declared supported resources; remote transfer requires complete adapter coverage. [CLI sources and export inventory](cli/README.md) documents the one runner and portable source boundary.

The pnpm 10.34.7 update is deferred. On Ubuntu 24.04 with Node 22.20.0, all five
launcher package-pin cases fail: dependency install/build markers are absent,
producer and changed-pin install counts are zero, and a deliberately failing
dependency install exits zero. Main and the same updated dependency graph with
only pnpm restored to 10.12.4 both pass all five unchanged cases. Keep the mature
npm updates and revisit the tool update separately.

From `default-seed` or a composed first-party edition, use
`rer preview` for fixed production output or
`rer dev` for live HMR.
In a terminal the first invocation stays in the foreground (without one,
`rer dev` returns once the app is ready); compatible repeats verify and
reuse the running server, print readiness and exit. Stop with
`rer preview --stop` or `rer dev --stop`
before build, verification, reset or data transfer. Both retain the owner
and canonical local state; the default idle timeout is 12 hours
(none for a project with scheduled triggers) and
the combined machine cap is 10. Bounded preparation uses the shared heavy-job
queue. See the exported RUN-LOCALLY guide for timeout, reuse, capacity, sign-in
and CI policy.

## Rehearse before signing a seed release

Run `rer rehearse --cwd /path/to/seed --ref HEAD` before announcing a release.
It exports the selected commit into a fresh repository outside the checkout,
with an empty `Initial commit` and one installation commit. The installation
projection removes publisher automation, preserves a dispatch-only managed
workflow, updates its recipe/copy metadata, adds schema-1 `rer-upstream.json`
(repository, tag/ref, exact source SHA), and regenerates changed lock identities
through Base's source-lock generator while retaining the publisher's source pins.
Uncommitted files and publisher history are absent. The source checkout is unchanged.

This installs dependencies and builds. Signers and seed lanes must use the heavy slot:

```sh
python3 -I /path/to/.tools/heavy-slot.py --remote auto -- rer rehearse --cwd /path/to/seed --ref HEAD
```

Use a committed clean worktree for remote routing and make the source available
on that runner. The command itself uses local Git objects and creates no remote;
only the declared operations may acquire dependencies over the network. Supply the
same Node and package-manager tools as the seed's trusted build. A fresh private
HOME/config/cache and a restricted environment keep caller provider credentials out.
The operations are trusted source code, not a sandbox for an untrusted seed.

Every declared `setup`, `build`, `verify`, `artifact` command runs in that order
from the scratch root, in its own `bash -e -o pipefail` process. Rehearsal continues
after failures, so one run reports every failing operation. A later command that
cannot start because a prior operation left a required input unavailable is
reported `NOT REACHED` with the missing-input diagnostic. Recovery prose is not
an executable operation. Shell variables and working-directory changes do not
carry between operations; filesystem changes do.

The summary prints PASS/FAIL/NOT REACHED, the first cause line and the full redacted
capture-log path. Logs survive scratch cleanup; `--keep` retains the repository and
its private HOME for diagnosis. `--operation-timeout-seconds N` defaults to 900;
`--timeout-seconds N` bounds preparation and all operations together (default 3600).
Both accept integer seconds from 1 to 86400. If no dispatch-only managed workflow
exists, provide the platform's immutable `--workflow-ref OWNER/REPO/.github/workflows/FILE.yml@SHA`.
`--repository OWNER/REPO` overrides the descriptor's source repository identity.
A branch/ref in the rehearsal upstream record identifies unreleased source; it is
not a signed stable-release record.

Exit codes: 0 all pass; 1 an operation failed or was not reached; 2 invalid flags;
3 preparation/source/declaration failure; 124 overall timeout; 130/143 interruption.
A per-operation timeout is FAIL and exit 1. With `--json`, stdout contains one
version-1 `result` event with `ok`, `exitCode`, source/install identities, elapsed
`seconds`, `captureLog` and every operation's command, status, cause and child
exit/signal. `rer rehearse --help` lists the flags. This proves local declared
build operations under the recorded host conditions; GitHub attestation, artifact
upload and provider deployment remain separate.
