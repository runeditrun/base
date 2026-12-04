# Portable command sources

To bring existing data into a seed, sign in as the owner and use its import
screen. First step: open this path on the destination app:

```text
/app/import
```

Import a supported source export using the authorized session. Choose the preview if the company wants to review the plan before applying it. Reconcile the result against native data;
use Undo from the same history when needed. Base's reference accepts people JSON
here, not installation `.rer` archives. Editions adopt this same door
with their own supported readers and native adapters.

`bin/rer.mjs` dispatches `cli/main.mjs`. Parsing/contract declarations, project
resolution, output/exits, shared lifecycle orchestration, local state/reset,
transfers, independent argv and diagnostics are separate modules. `dev-identity.mjs`
holds the per-checkout dev key (`.rer/local/dev-key.env`), the `RER_OPEN` URL,
the managed-installation refusal and the build-output dev-layer scan. Release retains
its own compatibility parser and producer and does not use the generic executor.

The browser installer that `rer install` opens, and Base's sign-in confirmation and
`/setup` frames, wear the seed's declared theme (`public/rer-theme.css`); the
contract and token table are under "Seed theme" in `onboarding/README.md`.

`node scripts/export-cli.mjs SEED_ROOT` copies the deterministic `sourceRoots`
in `cli/export.mjs`, preserving their relative topology under
`scripts/base-cli/`. `inventory.json` lists every source and SHA-256. Python
publication tooling and its data are included for release. The thin seed
`scripts/rer.mjs` dispatches that copy. `cli/shared.mjs` is the sole relocation
boundary and imports the existing `scripts/base-onboarding/`; no second onboarding
tree or neighboring checkout is used. The foundation composition maps copy these
same sources from an explicit committed Base revision and record their provenance.

`node scripts/export-cli.mjs --to-package SEED_ROOT [--version X]` instead moves a
vendored seed to package mode: it pins `@runeditrun/rer` exactly (default: the
latest published version), locks it, rewrites imports into the copy to the
package's exports and the command targets to `rer VERB`, rewrites delivery
operations, the shell scripts they and CI workflows run, and workflow lines to
`pnpm exec rer VERB` (`scripts/export-cli/calls.mjs`), and removes the copy; it
refuses, listing them, when the copy holds local edits. `cli/package-mode.mjs`
names what each mode's command targets are and reads the lockfile entry that
`check` requires (SC-13); `cli/package-calls.mjs` finds any of those commands
that still calls the removed copy, which `check` refuses (SC-13.package.calls). `global/README.md` lists the exports and the vendored
path each replaces.

## Create a seed from source

`exportReference` / `node scripts/export-reference.mjs NEW_PATH` creates a standalone copy of the
reference with runtime imports relocated into its own source tree and an explicit
transformation inventory. It preserves source/tool pins and the real app; it does
not substitute an application fixture. Frozen dependency installation occurs
separately. This is seed creation from source, not an export of an installed
owner's data. Refresh copied sources with the export tools after shared edits.

## Shared command lifecycle

Every first-party seed declares `commandAdapter` alongside its installer hooks.
`localInstaller.run` supplies shared setup lifecycle behavior; the RER command
path propagates failures as nonzero exits. Setup and the seed's configured local
workflow use `onboarding/commands.mjs`, local locks/recovery and the same
owner/sign-in hooks. The reference hook declaration is
`onboarding/operator-installer.mjs`. Seeds own answers, real migrations,
internal build/dev/verify targets and deployment policy. The CLI owns flags,
pins, containment, cancellation, capture, output and sequencing.

Shared local dev and preview runtimes bind an OS-assigned socket before reporting
its port over their private parent channel. The CLI confirms that the runtime
owns that socket, then updates the traffic proxy and scheduled-trigger target.
Custom runtime targets retain the assigned internal port contract: bind it
strictly. A healthy application on a different owned port causes an immediate
port-mismatch refusal. A start target can declare a finite positive `timeoutMs`
for listener announcement and health together; targets without it retain the
60-second default. The shared development target used by setup and dev declares
fifteen minutes for real Vite startup. A missing listener announcement reports
elapsed and allowed time and points to the runtime startup log; auxiliary
process sockets cannot satisfy readiness. An individual probe gets at most five
seconds by default. Concurrent
starts waiting on an existing server have one five-minute elapsed deadline,
including control requests and polling. Loopback HTTP requests use an elapsed
deadline, so a response that keeps sending bytes cannot extend readiness.

Signed: Run Edit Run fleet, 2026-11-17.

Before announcing `RER_READY`, `RER_OPEN` or the JSON `ready` event, managed
dev keeps its persona API check and opens the intended owner link in an isolated
headless browser through the public origin. It follows the fragment exchange,
cookies and server/client redirects to a 2xx page with visible usable controls,
without a busy/retry interstitial or loading state. The destination comes from
the application; no `/setup` path is assumed. Preview and demo also verify their
native owner entry, then issue a fresh single-use link for the owner.
Demo verifies that native entry before exchanging its persona dev key, preserving
the native entry authorization requirement. A front-door server permits routing
once its runtime can serve requests; registry readiness and ready announcements
still wait for the browser to verify the destination through that door.

This uses the checkout's locked Playwright and provisions its headless browser
on first use, as verification does. Browser provisioning has its own five-minute
deadline and uses the installer's browser cache. Set `PLAYWRIGHT_BROWSERS_PATH`
to select a different cache. On macOS, Chromium uses the system account's home
for keychain services and Playwright creates a fresh temporary browser profile.
The installer and app keep their own environment. Set `RER_OWNER_BROWSER_HOME`
to an absolute directory to override the home of this Chromium process.
Once the browser is installed, owner readiness allows three minutes on startup
for cold client builds and one minute when reattaching. Set
`RER_OWNER_READY_TIMEOUT_MS` to positive integer milliseconds to change it.
Failure exits 1 with `owner_entry_not_ready` and gives the startup log, last
destination, exchange status, client render progress, and any observed Chromium
exit status. The diagnostics omit entry credentials.
An available persona API or health endpoint alone cannot establish that the
owner's page is ready. Inline recovery-script text is not mistaken for a visible
busy page.

Before that readiness check, `rer dev` asks the app for one document no route
claims (`/rer-warmup`) and waits for any answer, so the app's router has rendered
once and the on-demand server module graph is loaded. A fresh install's owner entry
lands on first-run setup, which renders no route; without this step the whole
graph loaded under the owner's first signed-in page after setup, and every
signed-in request waited behind it. Five minutes without an answer exits 1 with
`first_render_failed`.

`rer dev` runs the local migration hook before starting the app and checking its
owner prerequisites. The shared operator hook reads every SQL file in the seed's
canonical `migrations/core` inventory, including changes pulled since the last
build, and prints the applied names. A failed migration stops startup with its
captured error and `rer setup` guidance. `rer demo` uses the same inventory in
its isolated state directory.

Signed: Run Edit Run fleet, 2026-11-17.

The shared operator adapter returns a named local prerequisite failure: the
field, found value and expected value. Secret settings report only set/unset.
This applies to dev and preview, including missing migration names, the durable
owner claim and the active owner. Legacy adapters returning false report their
`localPrerequisites` result.
Local operator mail requires `MAIL_PROVIDER=development`: some adopting seeds
select a real sender for hosted values even with local authentication enabled.
A hosted mail-off declaration (`none`, public settings and `mailOffSignIn`)
describes hosted behavior and does not establish a seed's local mail behavior.
Fresh setup refuses a hosted choice by field name and accepted value;
ordinary repeat `rer setup` repairs an already stored unsupported mail value to
`development`, preserving the owner, secrets and data. Hosted mail settings
remain in the deployment declaration and hosted environment.

Successful terminal setup saves declared nonsecret installer answers in owned
0600 storage under `.seed/installer`. A non-interactive repeat reuses those
answers, with explicit flags or an answers file taking precedence. Runtime
bindings remain separate: a local mail transport need not be a hosted setup
choice. Retained settings still determine secret readiness and owner conflicts;
setup never rebinds an existing owner. A newly required unanswered field causes
exit 3 with its manifest name and accepted input shape. Reset clears the saved
answers with the rest of the local installer state.
For older installations without an answer record, a runtime selection outside
the installer field's choices cannot replace an adapter-declared local choice.
Explicit answers and recorded installer choices still undergo strict validation.

## Browser prerequisites

Signed: Run Edit Run fleet, 2026-11-16.

`rer doctor` and `rer describe` inspect the checkout's Playwright registry
without launching or downloading a browser. Headless verification needs only
`chromium-headless-shell` when that Playwright pin provides it; older pins use
`chromium`. A checkout that also runs headed Chromium declares
`browser: { headless: false }` in its command adapter. That adds full Chromium
to verification's headless prerequisite. `rer run` also honors `--headed` and
`--debug` in the selected Playwright script or its forwarded arguments.

Missing executables are named with their use and one browser-only command
using the checkout's resolved Playwright CLI. Run `rer browser-install` (or that
command from the checkout root) to acquire browsers without verification.
`rer browser-install [--cwd DIR] [--json]` reads the exact Playwright version
pinned in `package-lock.json`, `pnpm-lock.yaml` or `package.json`, installs both
`chromium` and `chromium-headless-shell` into `PLAYWRIGHT_BROWSERS_PATH` (or
Playwright's default cache) with `PLAYWRIGHT_SKIP_BROWSER_GC=1` so other seeds'
builds in the same shared path survive, reports a fast no-op when already
installed, and prints `{version, browsersPath, installed, skipped}` with
`--json`. `rer install` installs locked dependencies without browsers. The first
`rer verify` (or declared Playwright `rer run`) downloads the required target; a
headless-only checkout downloads only the headless shell, using the pin's own
platform and revision.

## Back up and restore this installation

Use `rer export` / `rer import` to back up and restore this installation. This
is separate from bringing records in through the reviewed import door. Archive
restore has no door plan, reviewed fingerprint, reconciliation or Undo. Keep owner move-in instructions at `/app/import`.

Local `export --output FILE` and `import --input FILE` use the Base
portability implementation through the shared command runner and real Wrangler
bindings. Seed adapters declare their database, buckets and archive policy.
The selected dispatcher supplies `@runeditrun/rer/portability` when it loads a
package adapter, including an explicitly invoked package CLI outside the
checkout. An older checkout package therefore cannot silently supply an older
archive worker. The seed's declared bindings and executable policy still apply.
Export writes a new 0600 archive and reports its verified content hash, resource
counts, exclusions and configuration names. Import applies migrations, verifies
the archive and restores atomically into an empty destination. Stop dev or
preview before either operation. `import --journal LATER_ARCHIVE` also applies
the erasure journal of a later archive from the same installation, so a fresh
destination refuses rows erased since. Erasure-fence refusals (`erased_row`,
`erasure_epoch`, `later_journal`) exit 4. Reset preserves exports. Remote transfer is
available only when the adapter declares complete resource coverage. Unsupported
hosted export exits 2 before effects; unsupported import or transfer capability
can refuse with exit 4.
Failed local transfers write their classified diagnostic into the private
capture and name its path. If capture could not be created or written, the
failure says so. Unexpected native messages, SQL and row values stay private.

A first-party adapter may also declare `portability.hostedExport` as an argv
array, for example `['node', 'scripts/export.mjs']`. With that declaration,
`rer export --target remote --output exports/hosted` runs the seed's script
from the checkout root with `--remote --environment production --out exports/hosted`.
`--origin URL` maps to `--origin URL`; the script is responsible for honoring it
and selecting the hosted install. Without `--output`, rer chooses
`exports/hosted-<ISO timestamp>` (colons and dots replaced by hyphens).
The output can be a file or directory in the seed's format; no local archive
format or restore compatibility is implied. The closing summary names the hosted
install, output path and exit status, and the process returns the script's exit
code. See the adapter contract in `export/SEED-COMMAND-CONTRACT.md` for the path
and execution rules. Plain export and undeclared adapters keep their behavior.

Import defaults to `--target local`. An explicit `--origin` is accepted for a
local import only when it uses HTTP, its host is exactly `localhost`,
`127.0.0.1` or `[::1]`, and its port matches this checkout's configured local
dev port. Use the checkout's saved port, not an assumed 8787; without a saved
origin the local default is 8787. Every HTTPS origin, other host (including a
front-door `NAME.localhost`) or different port requires `--target remote`.
Otherwise import refuses before archive access or preparation hooks run.
Omitting `--origin`, or supplying a matching local origin, keeps the existing
local restore behavior. Explicit remote selection still requires an adapter
that supports complete remote import; it does not enable that capability.

Local D1 transfer includes SQLite VIRTUAL and STORED generated columns. Archives
retain their schema and carry only writable base cells; native expressions and
indexes in the migrated destination recompute on restore. The public runner's
generated-column journey compares every visible SQL cell as well as the archived
base rows across a fresh installation. Ordinary-table archives from before this
support remain compatible with the same schema.

Every first-party seed verifies local export/import/export equivalence for its
supported domain and resource data. With foundation's included auth settings,
each export advances the authority generation, so archive hashes may differ even
when retained domain and identity rows are equal. The technical foundation
currently has no product domain or background jobs; default-seed retains its durable jobs and
schedule records while omitting transient queue delivery state, local runtime
caches and logs, transfer bookkeeping, provider credentials,
provider link keys and transient provider sessions. Default-seed excludes
authentication identities and the owner claim; setup claims a fresh owner after
restore. Foundation explicitly retains selected identity tables and the original
owner claim. Both retain the installation sector.
Retained dependency links are marked as needing re-link, and provider sign-in
and first-setup enablement are off after import. Restore does not re-dispatch
jobs. Run setup after restore to create local configuration and initiate the
owner-approved provider re-link. With foundation's retained owner claim, the
original owner recovers access through ordinary native sign-in; setup does not
grant a new owner. A new binding or product effect needs an explicit policy and
integrated proof.

Setup reads the declared `rer-setup.json` with the shared reader and validates
answers against the shared manifest model. The manifest owns fields and managed
secret generation. `--owner-email` maps to its owner-claim email field; private
`--answers FILE` uses declared field names; FILE is relative to the checkout or an
absolute path anywhere, a regular file you own with mode 0600, never a symlink.
Existing owner, settings and data are kept.
The answers file may also carry `company`, what an agent already knows about the
company (`cli/company.mjs`). Its shared keys reach every seed the same way: the
setup fields the seed declares for them by Base's Business-field table (name to
APP_NAME, timeZone to WORKSPACE_TIMEZONE, ...) and `src/branding.json` (timeZone,
locale, currency, contact). A seed with a first-run hook commits
`src/first-run.json` naming what it takes and its defaults; setup writes the
company's content there and the Worker applies it once
(`modules/first-run/README.md`). Setup prints what it applied and each default it
assumed, for the agent to tell the owner in one line.
The owner name is used or defaulted only when the installer model declares
the adapter's name field (normally `displayName`). Nameless installers proceed
without it and refuse `--owner-name`. A custom `input.names.name` uses its declared
manifest default and receives `--owner-name`; it replaces the generated
`displayName` input while keeping the adapter's owner bootstrap hook.

Run `node --test --test-concurrency=2 cli/*.test.mjs` from Base. Base's shared tests
stay in Base; exported seeds carry runtime source and their own adopting tests.
CI uses `CLI_SHARD=1` through `5` for the five CLI push shards,
`MODULE_SHARD=1` through `6` for the module shards, and `REFERENCE_SHARD=1`,
`2` or `nightly` for reference checks. `CI_INCLUDE_JOURNEYS=true` adds the slower
CLI `reference-journey.test.mjs` and reference `journey-installer-browser`,
`journey-installer` and `journey-journey` checks to the CI plan; scheduled and tag
runs select them, and manual dispatch can opt in.

## Managed local serving

Choose `pnpm run preview` for a fixed production build and `pnpm run dev` for
source editing with Vite HMR. Preview fingerprints actual source, configuration,
lockfiles, tool versions and output bytes in a nonsecret `.rer/local` receipt;
changed or incomplete output is rebuilt. Changes made while serving do not
rebuild preview. A build that regenerates its own files declares them as
`generatedOutputs` on the command adapter (see the seed command contract); those
paths are not inputs, while any other file touched during the build is refused by name. Both use the same `.wrangler/state` and saved owner. Dev opens signed in through `RER_OPEN`. Stop before changing modes.

Setup, local import/restore, reset and local startup hold the checkout's exclusive
operation lock through completion (or until serving stops).
Its state-holder inspection selects only regular files under `.wrangler/state`,
including SQLite sidecars. Each local custody check gives inspection three seconds to answer. A confirmed
holder is refused with its PID and process name. If inspection cannot answer,
canonical-state commands probe existing SQLite databases with an immediate exclusive transaction,
then continue under the held checkout lock; another cooperating operation cannot
acquire it. A conflicting SQLite transaction is refused even when its PID could not
be inspected. The probe rolls back without changing rows. Neither proof inventories
idle unmanaged file handles or WAL readers. Keep the bounded inspection even when
the launch lock is free: skipping it would miss unmanaged state holders and saved
origin listeners that a completed inspection currently detects.
Demo uses the launch lock without opening canonical SQLite: probes can checkpoint
idle WAL or change read marks, and demo preserves every owner state byte.
Stop dev or preview before build, verification or data transfer; use the
documented `--stop` flag or Ctrl-C.

The shared public dev/preview proxy gives font bytes a real browser cache
lifetime so dev stylesheet replacement does not revalidate them on every page
load. Package fonts and content-hashed URLs are public and immutable for a year;
unhashed source fonts are public and fresh for an hour. Other response headers
are preserved, including CSS/JavaScript font imports and error responses. After
editing a font, hard reload the browser to fetch the changed bytes. Preview
continues to serve its fixed build; stop and restart it to rebuild edited source.
Existing seeds receive this policy by refreshing `scripts/base-cli/` with
`node scripts/export-cli.mjs SEED_ROOT` from Base (which also refreshes its paired
onboarding copy). For production, adopt the persistent root-head stylesheet,
primary preload and matched fallback described in `export/UI-CONVENTIONS.md`.

Both are managed servers. `--detach` returns after readiness, leaving the server
running; `--foreground` keeps the invocation active while serving. Preview
refreshes changed built assets and their ETags; source edits need a restart and
rebuild. A compatible repeated invocation verifies the registered application,
prints its readiness and automatic sign-in URLs and exits without a new build or sign-in.
Explicit conflicting host, port or timeout, or the other mode, refuses with
exit 4 and the correct stop command. `--stop` is idempotent;
start-only flags cannot accompany it. It requires no setup or tool versions.

### Scheduled triggers under dev

`rer dev` runs the Cron Triggers a project declares (`triggers.crons` in
`wrangler.jsonc` or `wrangler.json`) on their schedule, so alert evaluation,
retries and checks work on the owner's computer as they do deployed. Each
minute the CLI calls the local runtime's scheduled test endpoint
(`/cdn-cgi/handler/scheduled?cron=EXPRESSION`) for every trigger whose
expression matches, in UTC, and prints one line per run:
`RER_SCHEDULED 2026-10-10T18:32:00Z "* * * * *" ok 7ms` (or `failed (HTTP 500) ...`;
`--json` emits a `scheduled` event with `cron`, `ok`, `status`, `ms`). A run that
is still going when its next minute arrives is reported as skipped. The grammar
is the one the deploy kit accepts: five numeric fields with lists, ranges and
steps, day of week 1 (Sunday) to 7; anything else refuses `dev` at start by
name. Runs go straight to the runtime, so they do not count as activity for the
idle timeout, and they stop with `dev` (explicit stop, idle timeout, Ctrl-C or
an application exit). `preview` does not run schedules. A seed that does not
want this declares one adapter option: `commandAdapter(lifecycle, { scheduled: false, ... })`.

Without `--host`, `setup`, `dev` and `preview` on a fresh checkout bind
`127.0.0.1`; a seed declares another loopback host with the adapter option
`commandAdapter(lifecycle, { host: 'localhost', ... })` (one of `127.0.0.1`,
`localhost`, `::1`). Auth needs `localhost` because WebAuthn refuses an IP
address as its relying-party ID. A saved origin keeps its own host, and the
front door and `--host` take precedence.

### Local and production sign-in

`setup` claims the local owner and stops its temporary runtime. `dev` prints
`RER_OPEN` to open automatically as that owner. It does not capture email or
request a sign-in message. `dev --as EMAIL` on the running checkout prints an
`RER_OPEN` link that signs in that invited or active member.

`dev` is the checkout's real install: it refuses a `RER_DEMO` line in `.dev.vars`
or `.env` (Wrangler would hand it to the Worker and lift the owner's fences).
`dev --demo` is the seed's demo, and says that its owner fences are lifted.

A production deploy (`rer deploy`, or `--environment production`) and its dry run
report empty or default public company names and time zones and continue. The
notice names the setup answers that change them. A company can keep the seed's
own `APP_NAME` when another setup field such as `BUSINESS_NAME` gives its name.

When company content has been supplied (`src/first-run.json` carries `content`,
or `--answers` passes a `company` object), production also checks the
requirements in `src/first-run.json`. A seed can accept alternatives, require
individual answers, mark inputs optional and supply defaults. The first production
deploy and the offline dry run stop before building and name any missing inputs.
A redeploy to a Worker with an active production deployment names the missing
inputs in one warning and continues. With no company content supplied, the
deploy proceeds with the seed's own defaults. `--allow-seed-defaults` bypasses this preflight and
suppresses the notice. Other environments bypass these checks. See [First run](../modules/first-run/README.md).

Production deployment requires outbound email configured in the actual declared
bindings (`MAIL_PROVIDER`, `MAIL_FROM`, `MAIL_API_KEY`, and `MAIL_ACCOUNT_ID` for
Cloudflare), or an Auth SSO dependency selected through the setup manifest and
approved through the existing link flow. A redeploy can retain existing mail
secrets after the provider verifies the owned deployment: a declared `MAIL_FROM`,
`MAIL_RELAY_URL` or provider key not supplied this run counts when the Worker
already has it bound, so the same Cloudflare credentials redeploy with no private
file; a supplied invalid `MAIL_FROM`, or a Worker missing one, still refuses. Local setup and demo
do not require production mail credentials. Preview serves production output
and prints its ready address without a captured-mail sign-in flow.

A deployment can instead turn outbound email off on purpose. `MAIL_PROVIDER=none`
in the environment or the `--env-file` is accepted only when the seed's adapter
declares a sign-in that works without mail: the `commandAdapter` option
`mailOffSignIn`, one line naming the command a person runs from the checkout. Both
`rer deploy` and `rer deploy --dry-run` then pass the production sign-in check
without any mail input, bind nothing that can send, and report that outbound email
is off together with that command. `none` is inferred only by the relay sender
below, when it finds no sender; otherwise a missing
`MAIL_PROVIDER`, `later` or `direct` keeps today's refusal, a seed without the
declaration keeps today's refusal for `none` too, and `none` together with a
mail credential (`MAIL_API_KEY`, `SENDGRID_API_KEY`, `RESEND_API_KEY`,
`MAIL_PROVIDER_API_KEY`, `MAIL_ACCOUNT_ID` or `MAIL_RELAY_URL`) refuses before
anything is built or uploaded. The seed owns what an installation does with mail
off. The mail-off notice names the commands that turn mail on later for the
seed's declaration:

- Run Edit Run's relay (a seed declaring the four relay settings below as deploy
  secrets): `rer deploy` from a computer connected to a Business, with no
  `MAIL_*` settings in the environment or `--env-file`, gets the sender and
  switches the held `MAIL_PROVIDER=none` in one version. An agent that asked
  `rer business call mail.sender` itself writes the answer's settings and key
  to an owned 0600 env file and runs
  `rer deploy --env-file FILE --set-secret MAIL_PROVIDER,MAIL_FROM,MAIL_RELAY_URL,MAIL_API_KEY`.
- The seed's own provider (`MAIL_PROVIDER` declared as a deploy secret):
  `rer deploy --env-file FILE --set-secret MAIL_PROVIDER,MAIL_FROM,MAIL_API_KEY`.

A secret change that touches mail is checked as a whole before any provider
request: a mail setting in the environment or `--env-file` that the change does
not name is refused with the full `--set-secret` list (otherwise the Worker
keeps `MAIL_PROVIDER=none` beside a new key and sends nothing); switching
`MAIL_PROVIDER` to a provider needs that provider's sender and key in the same
change; `MAIL_PROVIDER=none` with a sending setting is refused; and the relay is
refused on a seed that declares no `MAIL_RELAY_URL` secret, naming its own
provider's command instead. A change that moves `MAIL_PROVIDER` off the relay
(to the seed's own provider or to `none`) removes the held `MAIL_RELAY_URL` in
a following version, so a later connected `rer deploy` keeps that mail instead
of reading the new key as a dead relay key; revoke the relay's sender with
`rer business call mail.sender.revoke --tool NAME`. Going back to a provider
after `MAIL_PROVIDER=none` is the same full change again; for the relay, the
four-name `--set-secret` with a fresh `mail.sender` answer (a connected
`rer deploy` leaves a Worker that still holds a key alone). `MAIL_RELAY_URL` is
set only together with `MAIL_PROVIDER=rer`.

**Mail from the Business this computer is connected to.** A seed that declares
`MAIL_PROVIDER`, `MAIL_FROM`, `MAIL_RELAY_URL` and `MAIL_API_KEY` as deploy
secrets, deployed with none of its mail inputs supplied, gets Run Edit Run's
owner-only relay sender on its first deploy: `rer deploy` asks the connected
Business's door for `mail.sender` (the tool's name is the product's, with the
environment in brackets outside production; its address is the public origin or
the Worker's workers.dev address) and deploys with `MAIL_PROVIDER=rer`, the
assigned `MAIL_FROM` and `MAIL_RELAY_URL`, and the key, which goes only into the
Worker's `MAIL_API_KEY` secret. The relay mails only the Business owner's
verified address, so the deploy's owner email must be that address. A redeploy
keeps the sender the Worker holds while the Business lists it as live for that
tool and address; after a disconnect or `rer business call mail.sender.revoke
--tool NAME` the held key is dead and the next connected deploy issues a new
one. A tool's sender belongs to one address: a deploy never replaces a live
sender that belongs to another Worker, and says to revoke it or to use another
`--environment`. Mail the Worker holds in the person's own provider is left
alone. A deploy that fails after the sender is issued but before the upload
leaves a live sender no Worker holds; it counts toward the Business's sender
cap and the next deploy for that tool replaces it. With no sender (no Business connected, or the Business refused),
the deploy says why in one line: a seed with `mailOffSignIn` then deploys with
`MAIL_PROVIDER=none`, and any other seed keeps the refusal above. A later deploy
from a connected computer switches a held `MAIL_PROVIDER=none` to the relay.

**Mail to a company's customers through Cloudflare.** After `mail.domain`
answers `ready`, merge its `binding.wrangler.send_email` into the top level of
the seed's `deploy.json` and its `settings` into `vars`. Deploy that committed
configuration with `rer deploy`. The same Worker upload binds `EMAIL`, keeps
the answer's sender and recipient restrictions, and sets `MAIL_PROVIDER=cloudflare`
and `MAIL_FROM`. The seed must send through `env.EMAIL`. The binding needs no
mail API key. For unverified recipients the company needs Workers Paid, its own
active Cloudflare zone, and Email Sending scope on its Cloudflare connection.

A seed can opt into a switchable public selector with one `deploy.json` edit:

```json
{
  "publicSettings": ["MAIL_PROVIDER"],
  "vars": { "MAIL_PROVIDER": "none" },
  "secrets": [
    { "binding": "MAIL_PROVIDER", "environment": "MAIL_PROVIDER", "optional": true }
  ]
}
```

Merge these entries into the existing declaration, keeping its other settings
and credentials. Retain the same `MAIL_PROVIDER=none` default in Wrangler vars
and the managed spec's `publicVariableNames`; the selector stays public in the
managed artifact, outside its secret names. `rer check` accepts this explicit
public default plus optional transport and reports conflicting source defaults.
`rer doctor` names the supported declaration when a source overlap is refused.
Declarations without this combination keep their previous behavior.

Use `rer deploy --set-secret MAIL_PROVIDER=sendgrid --set-secret MAIL_API_KEY
--env-file deploy.env` with the seed's declared sender and credential inputs.
The existing name-only form still reads the declared environment mapping.
`NAME=VALUE` is accepted only for opted-in public settings; credentials still
come from the environment or an owned 0600 `--env-file` and remain masked.
`rer deploy --unset-secret MAIL_PROVIDER,MAIL_API_KEY` removes those overrides
and restores the declared public default in the same Worker version. A plain
deploy preserves a held override. These changes use the existing ownership,
grouped-version and recovery machinery and preserve the admitted owner.

The adapter must apply that selection to the runtime as well as pass preflight.
For example, the foundation declares optional `MAIL_PROVIDER` and `MAIL_FROM`
environment-to-binding mappings in `deploy.json`, and makes `MAIL_API_KEY`
optional there; production preflight still requires all enabled-provider inputs.
Its mail facade returns no sender for `none`, so email requests report
`mail_unavailable` rather than claiming delivery. Independently authored adapters
must implement their own matching contract. Declarative operations loops can
offer `none` for optional mail; required delivery loops continue to fail while off.

— Codex, 2026-11-15T03:31:15Z

The production preflight also reads the product's `artifact.specInputs` in
`rer-packaging.json`, `packaging.json` or `scripts/delivery/base/packaging.json`,
and `management/integration/deployment-spec.json`. Public inputs come from
`publicVariableNames` or fixed `publicVariables`; credentials come from
`secretNames` and `optionalSecretNames`. Native `SENDGRID_API_KEY` and
`RESEND_API_KEY` satisfy their respective providers. When `MAIL_PROVIDER` is
`later` or absent, a declared native provider key plus a declared `MAIL_FROM`
resolves the deferred choice for preflight. An explicitly selected provider
still requires its own credentials. Undeclared environment values do not count;
the product's deploy adapter remains responsible for applying these settings.

`rer deploy --dry-run` accepts syntactically valid fixture senders on reserved
domains: `.test`, `.example`, `.invalid`, `.localhost`, and `example.com`,
`example.net` or `example.org` (including their subdomains). It prints the local
plan and the sender correction needed for a real deploy. A real deploy still
refuses these placeholder senders with `safety_refusal` before building or
uploading. Malformed senders and placeholders on ordinary domains refuse in
both modes. A dry run sends no mail and makes no Cloudflare request.

Idle timeout is `--idle-timeout SECONDS`, then `RER_SERVER_IDLE_SECONDS`, then
43200 seconds (12 hours). Only positive integer seconds are accepted. HTTP requests,
including assets, reset inactivity; a live request/stream prevents idle
shutdown. Internal health probes and Vite HMR control traffic do not prolong
serving; application WebSocket data messages count. Explicit stop and idle
expiry clean up owned descendants before releasing state and capacity.

The private registry defaults to the OS user's `~/.rer/servers` independently
of checkout and Codex home; `RER_SERVERS_DIR` selects an isolated directory.
The combined dev/preview cap is 10 (`RER_SERVER_LIMIT`, positive integer). A start that sets `RER_SERVER_LIMIT` is capped by that value, higher or lower, whatever running servers recorded; a start that sets nothing is capped by the lowest limit a running server's person set explicitly, and a limit recorded by a server that did not set it never lowers the cap.
`RER_SERVER_LIMIT_FILE` names a file holding one positive integer, read afresh at every start: that value is the limit for the start and overrides this process's `RER_SERVER_LIMIT` and every running server's recorded limit (servers started under the file still count). A fleet uses it so one current value, edited in the file, controls every run, including long-lived ones that still export an older `RER_SERVER_LIMIT`. A file that cannot be read or holds anything but a positive integer refuses the start, naming the file; the limit refusal names the file when it set the cap.
Starting reservations count. At the cap a start is refused with a plain message
naming each running server, its checkout and its stop command; rer never stops
another checkout's server to make room, in any mode. A run that declares itself
a test or CI journey with `RER_SERVER_JOURNEY=1`, on its own `--port`, neither
counts toward the cap nor is refused by it; its port must be free, as for any
server. Concurrent policy uses the stricter active limit among counted servers.
Symlink/cwd spellings share an instance; distinct worktrees remain distinct.
A start is also refused while available memory is below 1.5 GiB (`RER_SERVERS_MIN_MEMORY_BYTES`,
bytes, 0 for no floor), with the memory, the floor, the running servers and the override named.
Journeys and reuse of a checkout's own server are not refused. `dev` runs the project's own vite
entry with the pinned Node (no `pnpm exec` wrapper process); `preview`'s resident process holds only
Miniflare, while a short-lived child resolves the Worker options with Wrangler and hands them over
through a pipe (secrets never reach an argument).

Bounded workflows enter the queue before checkout custody. Managed serving
reserves under a short machine transaction, releases that transaction, then takes
checkout custody before finite preparation. A competing local operation refuses
immediately rather than waiting with a lease. Cleanup stops processes and releases private/state custody
before removing a generation's registry record. Stop waits never need
the machine transaction during process cleanup. A stale generation cannot remove
its replacement. Unverifiable foreign processes are never adopted or signalled.

## Bounded work

Heavy commands share the dependency-free Base job queue module exported with
the CLI: install/build/verify, browser suites, setup preparation and temporary app,
deploy's local build/validation, release's expensive phases and local transfer
resource work. Serving uses the registry, with finite preparation queued.
Labels include project, initiating verb/phase and a safe checkout digest. Use
`node scripts/base-cli/modules/job-queue/cli.mjs status` to inspect admission.
The CLI wrapper defaults `RER_JOBS_MAX_WAIT_SECONDS` to 1200 seconds; admission
timeout exits 75 without starting work, while the bare queue defaults to an
indefinite wait. Waits go to redacted progress/stderr. Nested commands validate
live lease membership and actual process ancestry before sharing the admitted slot.
Direct documented browser/runtime entrypoints and indirect package scripts join
the same executor. Original-caller `CI=true` skips admission; `CI=false` and unset CI queue.
Heavy verbs alone accept `--no-queue`, only with `CI=true`. Synthesized install
child CI does not change the original decision. Inspection/help,
stop and reset inventory/removal do not start a heavy job or application.

Before the seed's verification target, `verify` resolves the Vite configuration
in development mode and checks reachable source imports. It names the importer
and any path blocked by Vite's serving rules before the production build runs.

After the seed's verification target, `verify` runs two checks on the production
build served as `rer deploy` hosts it: `hosted-output.mjs` (built files and the deploy
identity) and `hydration/` (page sections hydrate as separate units; split into
`check.mjs` for the entry and standalone command, `browser.mjs` for Chromium, serving
and one load, `probe.mjs` for the in-page probe, `cases.mjs` for pages, cases and the
Cloudflare rewrite, `scripts.mjs` for which scripts are the application's, and
`verdict.mjs` for failures). SEED-COMMAND-CONTRACT.md,
"Hydration units", describes the check.

Run the CLI contract and current first-party seed checks as part of Base's
documented verification workflow. Structural `check` results and local runtime
checks do not establish hosted acceptance or provider delivery.

Portable hosting adds `--platform workers|container` to build, deploy, dev,
preview and local export/import. Workers remains the default; container support
must be declared in deploy.json. Container deploy takes `--host ssh://user@host`
and a private `--env-file`. See [container hosting](../modules/container/README.md)
for image/runtime, secrets, SSH and owner setup. `rer archive diff BEFORE AFTER`
validates both archives and lists changes written during a move without merging.

Container SSH deployment also accepts `--image IMAGE` to select an existing local
image instead of building, and `--bind-address`, `--http-port`, `--https-port` to
override `deploy.json`'s `container.ingress` bindings. Image identity is pinned
before transfer. See `modules/container/README.md` for the remote Python/Docker
requirements, ownership refusal rules and shared TCP/SNI proxy routing.

## The installable `rer` command

`@runeditrun/rer` packages these same portable sources with `onboarding/` at
Base's own layout and the global launcher in `global/`. Build it from a Base
checkout root with `node scripts/rer-package.mjs --out DIR`; the last stdout line
is the tarball's path. `global/package.json` is the one file that names the next
release version; a build from a commit not tagged `rer-v<version>` is stamped
`<version>-dev.g<sha8>`. The installed `rer` finds the nearest `OPERATIONS.json`
(or exactly `--cwd`, with no upward search) and runs the checkout's pinned `node_modules/@runeditrun/rer`, else
its vendored `scripts/rer.mjs` in process, else its own bundled `bin/rer.mjs`. A
pinned package that `node_modules` does not hold yet is installed by `rer install`
and `rer dev` first (the frozen `pnpm install`).
When a verb takes `--cwd DIR`, its relative file and directory options resolve from
`DIR`. Each input still follows that verb's file requirements. To call the
vendored script directly, use `node -- scripts/rer.mjs VERB [FLAGS]` so Node
passes `--env-file` through to rer.
Global verbs: `rer cli status|install|uninstall`, `rer list [DIR]`, `rer update`,
and the zero-setup `rer dev`, which composes the pinned dispatcher's public verbs so it
works on every pin. `global/README.md` is the package's own README; the package
root also carries the script installer, `install.sh`, kept in `global/`. The build is
reproducible and `.github/workflows/rer-release.yml` publishes it; see
`scripts/rer-package/README.md`. `verify:rer` packs, installs and launches it end
to end on the package-mode reference (served from a local registry, see
`scripts/rer-package/registry.mjs`), and drives `install.sh` and `rer update`
against that registry.


Owner-account application deploy completion is shared across standard and custom
hooks. An adapter can declare `deployDeclaration` (or `deploy.declaration`);
legacy hooks with one root owner deployment declaration are supported too. A
custom hook returns `{ deployed: true, origin }` once its upload is live (an
https origin; http only on a loopback host, or rer sends it nothing), plus
`setupToken` when its Worker holds a setup token other than the `SETUP_TOKEN`
rer passed it. rer waits until the origin's `/health` names the checkout's commit,
then runs the adapter's actual owner bootstrap with that token and prints the
sign-in address; a hook that reports no deployment, or whose app never names
the commit, fails with what happened and claims nothing. When the hook deployed
through the kit's standard deployment record, rer also records successful
ownership separately from retired secrets and removes the setup token before
returning success. A hook that deploys with the kit under its own state file
returns that file as `state` (`cli/deploy-hook-record.mjs` keeps the pointer):
every later step (inspect, setup token, owner record, `--set-secret`,
`--unset-secret`, `--remove`) reads that record, so rer claims and retires
the token the same way; a hook that keeps an unnamed record keeps its token. An owner
already claimed by the hook is kept without another bootstrap. An existing owner
is explicitly reported as kept. Function owner hooks run their complete
bootstrap flow; setup manifest paths do not replace it. A missing or ambiguous
declaration refuses completion. A kit or custom-hook deploy, except `--dry-run`,
first refuses uncommitted tracked source, naming the files, before any build or
upload.

The owner deployment declaration may set top-level `"productDirectory": ".rer/deploy/product"` for a product staged by the build or deploy hook. It must name a normalized checkout-relative subdirectory: no absolute path, backslash, empty, `.` or `..` segment. The directory must exist after the build or hook, with no symlink on its path. rer reads this field and passes `--product` only to the kit's packaging commands (`local-plan`, `deploy` and `health`). A public dry run passes `options.dryRun` to the seed deploy hook for offline preflight; without a custom hook, the owner deployer runs the build lifecycle. Both paths return `dryRun: true`, `deployed: false` and `providerChecked: false` while listing missing real-deploy inputs. Hooks must keep this preflight offline; the wrapper validates the artifacts of a legacy hook that returned a kit `state` with the local plan without contacting Cloudflare. A hook that returns no `state` has validated its own plan, and the declaration it names may be a stand-in a real deploy never plans against, so the wrapper skips that plan. Either way rer prints one `deploy: local dry run complete` line after its own plan step (or its skip) succeeds; a failure in that step names it. A hook that invokes the kit itself still supplies `--product` on its own invocation; the wrapper reads the declaration for its own steps. Omitting the field keeps packaging at the checkout root. State, root ownership, secret changes and removal keep their existing locations and behavior; dry run needs no credentials and never reads target secrets.

For an offline Workers dry run, a custom hook may explicitly select a separate
input file through `deployDeclaration` or `deploy.declaration`. The file names
the `project` and may list `vars`, `publicSettings`, `secrets` and `d1` bindings.
It may include a string `$comment` and a valid `compatibilityDate`. rer validates
the fields as written, including secret aliases, public defaults and import-door
values. When selection depends on `--env-file`, the selected file also governs
which inputs rer redacts. The hook checks its build offline and returns without
kit state. A versioned file, either standard owner filename (`deploy.json` or
`deploy-owner.json`), discovery, and every operation that needs kit authority
require a complete owner declaration. An incomplete selection fails in those
paths even when the checkout contains another valid declaration.

For a hosted owner claim, deploy looks for `--owner-name`, the adapter's declared
owner-name field in the environment or `--env-file`, the name saved by `rer setup`,
the connected Business and the installer’s defaults. It then derives a name from the designated owner’s mailbox or uses `Owner`. Names use the
same validation as setup. A dry run leaves owner settings and the hosted
installation untouched.

An adapter's live owner-email preflight runs before name resolution. During hosted provisioning, rer reports the current step and periodically
prints elapsed time while it waits for Cloudflare.

`--env-file` values are available in the command's preflight, custom hook and
child build environment and are redacted. Rer restores the caller environment
on success and failure. With `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_ACCOUNT_ID`
in that environment, including under `rer business run --grant`, `rer deploy`
rejects `CLOUDFLARE_*` and `CF_*` entries in `--env-file` and in the selected
environment's `.rer/deploy/<environment>.secrets.env` before provider calls.
`rer signin` applies the same rule to `--env-file`. The error names the file,
line and key. Standalone owners can supply Cloudflare credentials in an owned
0600 `--env-file` when both inputs are absent from the caller environment.

For seeds using the standard owner deploy controller, pass an owned 0600 JSON
file with `rer deploy --answers FILE --env-file deploy.env`. The file uses the
same installer field names and optional `company` object as `rer setup --answers`.
An absolute path can point outside the checkout. A relative path starts at the
checkout root. The answers file accepts owner identity and public installer
fields. Use `--env-file` for hosting settings such as Cloudflare credentials
and mail, and leave generated credentials to rer. If the caller environment or
`--env-file` also sets an answer's deploy binding, the values must agree.
When a seed declares a postal address input for `company.address`, any saved
setup address for that binding must also agree.

Add `--dry-run` for an offline build and a list of accepted field names.
The production checks and build use the mapped branding and first-run content.
Rer restores the checkout files after the build. A real deploy uses the existing
hosted owner flow and needs no local setup.

To brand an installation at deploy time, put `deploy.env.brand.json` beside the
`deploy.env` passed to `rer deploy --env-file deploy.env`. Rer appends
`.brand.json` to the exact env-file name so each environment can have its own
brand. Keep both inputs outside Git so they travel with the installation across
release checkouts.

```json
{
  "name": "Harbour Records",
  "primaryColor": "#1286AB",
  "markColor": "#F9D357",
  "logoUrl": "https://harbour.example/brand/logo.svg"
}
```

`name` is required. The colours and public HTTPS logo are optional and replace
the corresponding values in `src/branding.json` for the build. A seed shows the
fields its compiled surfaces read. Base's Lobby and sign-in support the logo.
Rer applies the same values in the local dry run and real build through the
standard owner deploy controller. The build restores the source files before
packaging and health continues to report the checkout commit as `sourceSha`.
Production setup requirements still apply. Use the company's name for a
seed that checks for its default name. An absent sidecar uses the seed's
normal source and setup values.

SIGTERM cancels provider requests, response reads, polling waits and owned child
processes, releases the deployment lock and retains deployment state for resume.
`rer deploy` exits 143 on SIGTERM (130 on SIGINT); repeat the command with fresh
credentials to resume. An unconfirmed provider create remains uncertain rather
than being repeated or adopted by name.

`--remove`, `--set-secret` and `--unset-secret` always go
through the owner-account controller, without invoking the application's build
or deploy hook. `--set-secret A,B` (or the flag repeated) changes several
secrets in one Worker version or none, after checking that each is declared
and, when set, has its value. Failure reports distinguish deployment, owner claim and token
retirement and preserve the environment, checkout and env-file in recovery
commands. Retirement can be finished with `rer deploy --unset-secret SETUP_TOKEN`
plus the same `--environment`, `--env-file` and `--cwd` arguments.

A seed may declare an optional `commandAdapter.deployPolicy` function:

```js
import { missing } from '@runeditrun/rer/errors';

const deployPolicy = async ({ root, options, environment, env, bindings,
 declaration, declarationPath }) => {
 // Normalize any seed-specific choices in a local copy, then validate the
 // applicable operation. Binding values already resolve declared env aliases.
 if (options.setSecret && env.MAIL_MODE === 'off'
  && options.setSecret.split(',').some(name => name === 'OUTBOUND_TOKEN' && bindings[name]?.trim())) {
  throw missing('Credentials are not bound while email is off.');
 }
};
```

The public application `rer deploy` door awaits this hook once, before dispatching
any build, custom deploy hook or owner-account provider operation, including
account/subdomain lookup and receipt recovery. It runs for ordinary deploy,
`--dry-run`, `--set-secret`, `--unset-secret`, `--rotate-secret`,
`--reopen-installation-key` and `--remove`; the seed chooses which policy applies
to each operation, allowing cleanup where appropriate. Run-site, hosted-demo and
independent-command doors retain their own contracts. A policy must stay local:
no provider calls, build, settings writes or secret output.

`options` is a copy of the parsed CLI options: repeated/comma-separated secret
flags have their usual deduplicated binding-name list. `environment` defaults to
`production`. `env` is the effective deploy environment (process environment,
then the owned `--env-file` override, then existing declared owner/generated
input supply). `bindings` starts with declaration `vars` and overlays nonblank
secret values under their declared Worker binding names, using each secret's
`environment` mapping. For example, `{binding:'OUTBOUND_TOKEN',
environment:'EMAIL_API_KEY'}` exposes `env.EMAIL_API_KEY` as
`bindings.OUTBOUND_TOKEN`; ambient `env.OUTBOUND_TOKEN` cannot override that
mapping. These are proposed local inputs, not a read of existing hosted secrets.
`root`, `declaration` and checkout-relative `declarationPath` name the selected
checkout and deploy declaration. Values are private; do not log them.

This is a validation hook: treat inputs as read-only; its return value is ignored.
Seed-specific provider enums and additional aliases remain the seed's job:
normalize them into a local copy before checking policy. Keep any deploy hook's
existing runtime normalization. A successful policy returns normally; throw a
`RerError` from the same rer copy/package to refuse. `missing(message)` gives exit
3 and JSON `error` with `code:"missing_input"`, `message`, `exitCode:3`, followed
by `result` with `ok:false`, `exitCode:3`; `refuse(message)` retains the existing
exit-4 `safety_refusal`. Other errors retain the existing command-failure path.
A refusal stops before any provider contact. A declared non-function policy is
an invalid invocation (exit 2).

Seeds without this optional hook keep the existing contract: secret mutations
use the owner-account controller's declaration, value and ownership checks,
without invoking the application's build/deploy hook or the full-deploy
production-auth preflight. Full deployments still run that shared preflight.
No seed-specific mail policy is inferred. Low-level kit/controller callers remain
responsible for their own policy; this hook belongs to the public CLI adapter.

## Local business signals

`rer business scan [DIR...] [--json]` reads local source and configuration names;
with no directories it scans the current directory. It needs no RER project
declaration, dependency installation, network access or command execution.
Both forms write one JSON document with schema `rer-business-signals/1`,
`source: "local"`, a `signals` array and a numeric `withheld` count. Each signal
has `kind`, `value` (a name), relative `locator`, repository basename `repo`,
`class` (`live-use` or `trace` for examples/comments), and `observedAt`.
Identical `(kind, value, repo, class)` signals are emitted once with an occurrence
`count` and the first matching `locator`. `secret-file` signals are exempt: each
denied file keeps its own path, size and modification time.

A nested checkout with its own `.git` directory starts a new repository: its
signals use that directory's basename and locators relative to it. Gitdir files
for submodules also start repository boundaries; below each scan root,
linked worktrees are skipped without following their gitdir pointers. Agent
and editor folders such as
`.claude/`, `.codex/`, `.cursor/`, `.worktrees/`, `.idea/`, `.vscode/`,
`.windsurf/` and `.continue/` are also skipped below each scan root. A
caller-named linked worktree or tool directory is scanned, as is a root beneath
tool directories.
The document's `skipped` object counts pruned boundaries by kind:
`linkedWorktrees`, `toolDirectories`, `generatedDirectories` (including
dependencies), and `gitDirectories`. These counts contain no paths and count
only the skipped boundary, not anything inside it. Git metadata below a scan
root, including `.git/worktrees/`, is never walked. A root that is itself a
`.git` directory is refused with a nonzero exit status and no paths in the
output. Generated and vendored trees are excluded relative to each scan root,
so an explicitly named ordinary root remains scannable even below a directory
named `build` or `vendor`.

`config-key` observations come only from JSON (including JSONC), YAML and TOML
files in configuration directories (such as
`config/`, `.github/`, `deploy/`, `charts/`, `k8s/` and `infra/`) and known
configuration names (such as `wrangler.*`, `docker-compose*.yaml`, `settings.*`
and `*.config.json`). Test/fixture data, translations, locales, samples, exports,
lockfiles and generated files contribute no config keys, even under a config
directory. Each file contributes at most `configKeyLimit` distinct key paths;
the document declares that limit (currently 200). JavaScript and TypeScript
config files are not read or parsed; dependencies still come from manifests.

This is names-only discovery: configuration values and file contents are not
emitted. Denied secret files are never opened; their `secret-file` observations
contain only the filename, path, size and modification time. Sensitive-looking
outbound names are dropped entirely and counted in `withheld`. Symlinks, build
outputs and dependency trees are skipped. Unsupported syntax yields no signal;
an empty result is not proof that a repository has no business dependencies.

`INSTALLATION_KEY` has a dedicated rotation path: `rer deploy --rotate-secret INSTALLATION_KEY`
saves current and previous values privately before publishing both as one Worker
version, reseals and verifies all dependency keys in the recorded D1, then retires
the previous binding. Routine rotation uses only the current/previous pair;
older retired keys require explicit reopen. By default, every retired key remains
in the same private 0600,
Git-ignored `.rer/deploy/<environment>.secrets.env` custody as `SESSION_SECRET`,
in `INSTALLATION_KEY_RETIRED=<kid>:<value>[,<kid>:<value>...]`. Retired values
never enter routine Worker bindings or installation archives. Back up this file
securely and copy it when moving the deployment to another checkout. If rotation
stops, run the same command again; it resumes the saved pair. Manual set/unset of
these bindings is refused.

Retain each retired key until no D1 Time Travel recovery point or exported backup
predates the completed rotation that retired it or otherwise needs that key.
After any rotation or reopen has finished, edit
`.rer/deploy/<environment>.secrets.env` and remove only its `<kid>:<value>` entry
from `INSTALLATION_KEY_RETIRED`, keeping valid comma separators; remove the
assignment if no entries remain. Preserve the current key, all other entries
and the file's owned 0600 permissions. There is no per-key removal command;
reopening a removed ID refuses before provider writes unless its custody is restored.

A D1 backup or Time Travel restore from before a rotation can restore ciphertext
that needs retired keys. Select a retained key explicitly:

```sh
rer deploy --reopen-installation-key KID
```

Use the envelope's installation `kid` or its entry in private retired custody;
this ID is different from the signing JWK's ID. Include the original deployment's
`--environment` and `--env-file` when applicable. This command publishes the
current key and selected retired key as `INSTALLATION_KEY_PREVIOUS`, reseals all
dependency keys through the recorded D1, verifies them under the current key,
then removes the previous binding while retaining all retired custody. It skips
the build and upload hook. CLI-side reopen rekey receives every validated retired key
in custody, allowing a mid-rotation snapshot with multiple retired envelope IDs
to reopen with either ID; these additional keys are never Worker bindings.
Reopen/rekey prints the D1 `key_ids` tail and custody availability for each history
ID before opening rows, even when the tail is unavailable. A whole pre-rotation
restore whose history tail is unavailable reports `installation_key_unavailable`;
`installation_key_version_unknown` applies to a known row ID only after that
history custody check succeeds.
A failure preserves the exact pair and reopen marker;
repeat the same command before other deploy changes. Missing retired custody
refuses with `installation_key_unavailable` before any provider write: recover
the private file before reopening. For backups spanning several rotations,
retain every historical key they need; unrelated ciphertext never silently regenerates keys.

Base versions before #367 cannot open sealed dependency keys. Roll forward to a
sealing-capable Base version after restoring D1; rolling code back cannot decrypt
the rows. The CLI has no old-Base capability receipt or code rollback command,
so it cannot preflight an out-of-band provider rollback. Current Base rejects a
sealed key passed to its plaintext signing path with `installation_key_sealed_rollback`.

On loopback, `rer preview` prints `RER_OPEN` for native owner entry.
`rer demo` keeps its persona link and also prints `RER_OWNER_OPEN` for a native
owner session in its isolated demo data. These native entry links work once,
expire within 15 minutes and are never saved. Restarting retires them.

## Business device credential storage

Business state lives in `$RER_BUSINESS_STATE_DIR` when set, otherwise in
`business/` inside rer's home (`cli/rer-home.mjs`: `RER_HOME`, a `.rer-home` rer
made at or above the current folder, Codex's sandbox's own `.rer-home`, else
`~/.rer`). The device credential is an atomic `0600` file whenever a folder is
named: `$RER_BUSINESS_CREDENTIAL_DIR` when set, otherwise `credentials/` inside
the state folder when `$RER_BUSINESS_STATE_DIR` is set or a folder home is in use
(an agent's sandbox, such as Codex's). Either folder must be caller-owned, mode `0700`, and must not
be a symbolic link; unsafe folders are refused. With a folder named, credential
operations never touch OS credential storage.

With neither variable set, the credential goes to the OS Keychain on macOS or
Secret Service on Linux. Where that refuses or is unreachable (an agent sandbox, a
headless session, no `secret-tool`), it goes to `~/.rer/business/credentials`
instead, with one line on stderr. Commands read that file first and then the OS
store, so a computer already paired in the Keychain keeps working. Filenames use
a digest derived from the platform origin and Business ID. Device secrets never
appear in filenames or storage diagnostics. All public Business commands use the
same selection when accessing device credentials.

macOS `security` and Linux `secret-tool` get 90 seconds to answer before rer
gives up; a computer under heavy load can need most of that. Set
`RER_KEYCHAIN_TIMEOUT_SECONDS` (1 to 3600) to change it. A deploy that cannot read
the credential in that time has not built or uploaded anything and exits non-zero;
when the Worker already holds Run Edit Run's mail sender, the deploy goes on with
that sender and prints one warning line, and exits 0 if it goes live.

A sealed launcher must set both directories consistently for **every** Business
invocation, including the service process. Setting the state directory alone does
not select file credential storage. For a private, per-session pair of directories:

```sh
umask 077
business_session_dir="$(mktemp -d)"
mkdir "$business_session_dir/state" "$business_session_dir/credentials"
export RER_BUSINESS_STATE_DIR="$business_session_dir/state"
export RER_BUSINESS_CREDENTIAL_DIR="$business_session_dir/credentials"
rer business connect --business ID
rer business status
```

Keep both values available to subsequent commands and service invocations for
that session.

## Run your business demo

```sh
rer business setup --origin https://app.runeditrun.com --session-file /private/path/owner.session
```

This creates the Business for the synthetic Juniper Harbor Software company in
`cli/business/setup-company.json` and saves its profile, through the platform's
owner routes (`GET` and `POST /api/business`, then `GET` and `PUT
/api/business/ID/profile`) using the signed-in person's session. It provisions
no seeds. The session file must be an owned regular file with mode `0600`,
containing only `rer_session=VALUE` or `__Host-rer_session=VALUE`. Symbolic links
are refused. The session is read in process, sent only as the platform Cookie
header, and never printed or placed in argv, local Business state or a receipt.
`--confirm-demo` is accepted for compatibility.

Hosting defaults to `managed`; `--hosting assisted` and `--hosting self_host`
are also supported. There is no `hosted` alias. Both normal output and `--json`
print the receipt: `business_id`, `name`, `default_hosting`, `created` and
`profile` (`saved` or `unchanged`). Run it again to reuse the same Business: a
repeat whose profile matches changes nothing, and a Business of that name with
other hosting is refused (`existing_demo_hosting_differs`). Errors print a named
`{code}` to stderr and exit 1. This command does not pair the computer or use
its stored device credential.

## Sync agent contract clauses

`rer door clauses --write` synchronizes Base's thirteen shared agent duties
into a seed's `CONTRACT.md` and runs its contract-docs generator and check.
It requires the seed's `Shared duties (Base)` table and skips duties listed
in its `Base duty` column; only unlisted duties need clause synchronization.
Without that table it refuses before writing any files.
`rer door clauses --check` skips the same listed duties, names missing or stale
unlisted clauses and exits nonzero; without a table it checks all thirteen duties.
`--cwd DIR` selects the seed root. Existing statuses, evidence and gaps survive,
new clauses start missing, and seed-owned AGENT and SURFACE clauses stay intact.
Run the edition's source-lock command last. See
[Contract clauses](../modules/agent-door/ADOPTING.md#contract-clauses) for source
delivery and generation details.


## Size measurement isolation

`rer size` uses the disposable host's preparation API to hold queue consumers
before owner setup or fixtures can enqueue work. Producers and declared scheduled
handlers still run. Setup `waitUntil` work settles before the first flow.
A request failure, timeout or unsettled measurement stops that session before
another repeat, flow or size: aborting the client does not prove D1 cancellation.
`--write-statements DIR` retains both size files on failure, marking partial and
unattempted sizes `complete:false`; these files keep the existing statement names,
SQL and bound parameters and carry diagnostic flow summaries. Missing work never
produces a passing growth verdict. See the size section of
[the command contract](../export/SEED-COMMAND-CONTRACT.md#statement-size-and-growth-sc-15).

## Serve a paired app to an MCP client

Connect the computer with `rer business connect --business ID`. In Business,
pair the tool with `app.pair` and complete `app.verify_owner`. Use the seed
name from that pairing, or the installation UUID the pairing returned.

```sh
rer business app mcp --app uptime --scope monitors:read
```

Set the MCP client’s command to `rer` and its arguments to
`["business", "app", "mcp", "--app", "uptime", "--scope", "monitors:read"]`.
Get the scopes from the seed’s documentation and repeat `--scope` for each one.
The seed also lists each tool’s scope at `_meta["com.runeditrun/scope"]`. When several installations use the
same seed name, add `--installation-id ID`. The command uses stdio MCP
revision 2025-11-25 and forwards the app’s `tools/list` and `tools/call`,
including tool results and approval requests.

The owner approves this computer, installation, canonical `/mcp` address and
scopes in Business. `rer business call app.access` and the Business MCP expose
the resulting `broker_required` consent metadata. A `seed_token_unavailable`
refusal points to pairing, owner verification or a seed shared by several
installations.

The CLI connects to the Unix socket named by `RER_APP_BROKER_SOCKET` (default
`/run/rer/app-broker.sock`). The fleet provisions this socket per computer.
Its supervisor starts one `node /trusted/base/cli/business/app-broker.mjs`
worker per accepted connection, under a dedicated OS identity, using a
trusted runtime, code, working directory and environment outside the editable
checkout. Restrict socket access to the approved agent. A service can attach
the accepted socket to stdin and stdout, keep stderr for diagnostics, and
open a broker-only credential file on fd 3 before executing Node. The file
must contain one JSON object with `origin`, `businessId`, `deviceCredential`
and `brokerSecret`. Keep the file, supervisor and worker process inaccessible
to the agent and its shell. Supply only the socket path to the agent. Each
executor needs an independent random 32-byte secret encoded as 64 lowercase
hex characters. Platform stores the SHA-256 digest of those ASCII characters.

The first socket line selects the app and scopes using the CLI argument array.
Subsequent lines are MCP requests. The worker fixes the Business from its
private configuration and pins the installation and resource on first issuance.
It consumes the private HTTP 201 inside the worker, sends the app bearer only
to that exact resource with redirects disabled, refreshes before expiry and
retries once on HTTP 401. Pairing and owner consent also apply on renewal.
Restart the bridge to accept a changed address. An unavailable broker prevents
the app session from starting.

## Run a command with a Business grant

Pair with the Business using `rer business connect --business ID`. The owner
approves this agent, ticks **Run software commands with an approved cloud grant**,
Connects Cloudflare, selects the exact Business account and approves a per-agent
grant with explicit resource permissions and expiry. These choices install nothing.

```sh
rer business run --grant GRANT_ID -- rer deploy
rer business run --grant GRANT_ID -- any-command 'argument with spaces'
```

`cloudflare.token` in the Business MCP describes the exchange without returning a
credential. Only the paired rer exchange receives a child token; the parent OAuth
credential stays on the trusted server. The command gets `CLOUDFLARE_API_TOKEN`
and `CLOUDFLARE_ACCOUNT_ID` in its environment. The child also receives
`RER_BUSINESS_GRANT` set to the grant ID, so a queue or tool can recognise a
granted command. This marker contains only the ID, never the credential. Cloudflare credential aliases from
the caller environment are removed. No shell is inserted and arguments after
`--`, including help flags, are passed unchanged. Existing `run [--once]` continues
its computer check-in behavior.

This is an environment boundary, not a sandbox. The selected process and its
descendants can read and use the credential, and a malicious process can disclose
it or read other files or OS credentials available to the same user. Use software
you trust. Output masks the credential and common encoded forms across chunk
boundaries; it cannot hide every transformation a malicious process invents.
Commands may load their own files and credentials. The wrapper supplies only the
approved credential, never retries with broader or ambient access, and does not
protect a process from its own deliberate credential loading.

The child expires after at most 15 minutes, bounded also by the grant and the
provider authorization. Before starting the command, stderr shows the child's
UTC credential expiry and minutes remaining, rounded up. The wrapper interrupts
a command at that expiry and reports that the credential expired, with
`run it again to resume` and the caller exit status. Invoke the command again to
obtain a new credential; the command's own behavior determines how work resumes.
The old credential is not extended or renewed.
Child exit codes and Unix terminating signals are preserved. At expiry the wrapper
sends SIGTERM: shell status 143 holds only for a command that exits on SIGTERM.
A process still running after the existing three-second grace is killed with
SIGKILL (shell status 137). A child that handles the signal keeps its own exit code. There is no separate synthetic
expiry failure code: the expiry message distinguishes it from a child failure. The wrapper requests revocation after success, failure,
signals or spawn failure; SIGKILL,
crashes, network loss and lost acknowledgements may leave a token until server
expiry. Cleanup has
its own stderr status, including **unconfirmed**, which is never called revoked.
The safe lease ID in that status supports `rer business cleanup LEASE` to retry
revocation and `rer business cleanup LEASE --status` to read its status. Cleanup
needs the original pairing, but does not require the removed deploy action or an
active grant. No child token is saved in state, OS storage, logs or MCP output.

Expiry guidance: Codex, 17 November 2026.

When the exchange refuses, the command never starts and the wrapper exits 1.
If Business names why, stderr shows one line: `Not started:` and Business's gap
sentence, then `The grant stays pending; nothing was issued.` for a pending
grant. When the refusal carries the Cloudflare permission catalogue's shape,
the line ends with its two counts only, for example
`catalogue: 93 rows, 7 mention Workers (see the audit row cloudflare.token.catalogue)`;
the rows themselves stay in that audit row. No other part of the refusal is
printed. Without a gap, the general refusal line names what to check in Business.

Signed: Run Edit Run fleet, 2026-11-17.
