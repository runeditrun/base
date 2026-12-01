# Run it locally

To set this seed up for a company (its name, brand and data, or a deploy to its own Cloudflare account), follow [github.com/runeditrun/agent-harness](https://github.com/runeditrun/agent-harness): its `README.md`, then `skills/bring-it-up`.

## In a checkout of this repository

You cloned it, or you are an agent working in it. From the checkout root:

```sh
npx -y --cache .rer-home/npm @runeditrun/rer@PIN install
npx -y --cache .rer-home/npm @runeditrun/rer@PIN setup --owner-email you@example.com
npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev
```

`PIN` is the exact `@runeditrun/rer` version this checkout's `package.json` pins
in `devDependencies`; print it with
`node -p "require('./package.json').devDependencies['@runeditrun/rer']"`. That pin
is the rer version for this checkout, so this README never names one. Below,
`rer VERB` means `npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB` from the
checkout root, never a bare `rer` from PATH (an older global `rer` can win
there). A checkout whose `package.json` has no such pin carries its own copy of
rer, which any launcher version runs. These lines need Node 22 or later; without
it, the installer in the next section brings its own.

`dev` prints `RER_READY` and a sign-in link (`RER_OPEN`). Stop it with
`rer dev --stop`.

### First run on a new machine: the browser

`rer dev` checks the owner sign-in in headless Chromium before it prints
`RER_OPEN`, and the browser tests run in Chromium. Both use this checkout's own
Playwright (`@playwright/test` in `package.json`) and the Chromium revision it
pins, so there is one browser to install. `rer dev` downloads it on first need,
which can take several minutes. To fetch it ahead (a new machine, or after the
Playwright pin changes), run this after `rer install`:

```sh
node node_modules/@playwright/test/cli.js install chromium
```

If `NODE_PATH` names a global Playwright (some cloud images set one), run these
commands with `NODE_PATH` unset so nothing outside the checkout is picked up.

## Without a checkout: launch by name

To start from nothing, launch by repository name. This clones a new checkout
into `run-foundation`, so do not use it inside an existing one:

```sh
npm view @runeditrun/rer time dist-tags --json | node -e 'const p=JSON.parse(require("fs").readFileSync(0)),t=p.time,l=t[p["dist-tags"].latest];console.log(Object.keys(t).filter(v=>/^\d+\.\d+\.\d+$/.test(v)&&t[v]<=l&&Date.now()-Date.parse(t[v])>=6e5).sort((a,b)=>t[a]<t[b]?-1:1).pop())'
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev just-every/run-foundation
```

`VERSION` is one rer version for the whole session: the newest npm has listed for at least
10 minutes (for minutes after each publish, `@latest` can name a version npm cannot install yet).
Print it once with the first line above and write that number into every command, as rer's own
messages do. It clones the repository, installs the pinned dependencies, sets up a local owner on
a free port, starts the real app and prints `RER_READY` and a sign-in link. Without Node 22 or
later, run `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-foundation`
instead; it brings its own Node. From then on you are in a checkout: use the section above.
A person who wants a bare `rer` can run `npx -y @runeditrun/rer cli install`.

## Data move-in

For a product that offers data move-in, sign in as the owner and use its import
screen. First step: open this path on the destination app:

```text
/app/import
```

Upload a supported source export, review the plan and its differences, then
approve that exact plan to apply it. Reconcile the result against native data;
use Undo from the same history when needed. Base's reference accepts people JSON
here, not installation `.rer` archives. Editions adopt this same door
with their own supported readers and native adapters.

This technical foundation has no product import screen or product data yet.
When adding data move-in, mount the shared door and build `/app/import` before
publishing that workflow; do not add a separate importer. Follow Base's
[door adoption guide](https://github.com/runeditrun/base/blob/main/modules/import-kit/src/door/ADOPTING.md).

## How the commands behave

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
Open that URL on this computer: the app opens signed in as the owner and
finishes first-run setup at `/setup`. Treat the line as a credential.
`dev --as PERSONA` starts as a persona or signed out;
`dev --as THEIR_EMAIL` signs in an invited member on the running checkout. Until first-run completion is stored durably, app routes send the signed-in owner to `/setup`;
signed-out visitors sign in and return there. Once complete, `/setup` opens the
app or settings. Development and demo mail is silently suppressed.

In dev and demo, invite a person and choose **Sign in as <name>** in operator
access or at `/signin`. The same one-click entry opens `/app` with their assigned
role. Each local browser profile first opens `RER_OPEN` for the checkout key
cookie. Mail is silently suppressed; there is no email-reading step.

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
owner and origin preserves existing owner/data and exact private settings.
Conflicting saved identity or origin reports an actionable recovery path.
Review reset's exact removal inventory before confirmation. If data must be
kept, back up this installation first; restore that archive
only into an empty destination.

Queue waits report immediately with a reason and numeric one-based position,
then refresh about every 15 seconds while waiting. From the runnable project
root, inspect the live queue with
`node scripts/base-cli/modules/job-queue/cli.mjs status`.

Use the setup prompt instead of `--owner-email` when entering the real owner
mailbox. Open the `RER_OPEN` URL printed by `dev` on this computer; the app opens
signed in as the owner; `dev --as THEIR_EMAIL` signs in an invited member on the running checkout. No external
email is sent in development or demo mode. `dev` serves
live editing with HMR and stays in the foreground on its first invocation; a
compatible repeated invocation reuses the server and exits. Stop `dev` with
`rer dev --stop` or Ctrl-C, and stop `preview` with
`rer preview --stop` before build or verification.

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
rer import --input exports/installation.rer --yes
```

These commands save and restore a supported installation archive. They do not
use the reviewed import door or provide its plan, reconciliation and Undo.
Archive restore requires an empty destination and explicit confirmation. Use
the signed-in import door when bringing records in.

`verify` ends by loading each public page of the production build in Chromium to
prove its sections hydrate as separate units (`src/base/hydration/README.md`); it
uses the browser from "First run on a new machine" above.

Reset is destructive local cleanup. Archive restore requires an empty destination and
explicit confirmation. Use `rer describe` to inspect the
checkout's actual commands and flags. The Node and pnpm versions are the ones
`package.json` pins (`engines.node`, `packageManager`). Read `RUN-LOCALLY.md` for data custody, deploy requirements and
remote-transfer support.

## Foundation scope

This is a technical foundation, not a finished product. It includes Hono,
TanStack Start, Vite, React, Cloudflare, D1 and real owner/operator
authentication, with no precreated owner, product domain or background jobs.
The edition owns its complete product experience and may change its source,
schema, UI, framework, infrastructure and integration method.

Private HTTP routes and Start functions must authorize native sessions inside
every server function, including direct transport calls. Route guards alone are
insufficient. Keep server-only modules and secrets out of client bundles.
Unknown documents and missing assets return real 404s. Keep Queue/Cron handlers
and named Worker exports in `src/server.ts`; the dispatcher only selects HTTP
ownership.

The edition has two homepages. An installed instance's `/` is the Lobby, served
by `src/server.ts` from `src/base/lobby.ts` with `GET /setup/state`: Sign in, or
Finish setup until the owner confirms first-run setup. `src/identity.ts` holds
its edition identity (the name from `src/branding.json`, its purpose, tagline,
sign-in route and run site origin). The purpose keeps a `{deployment}` placeholder,
which the Lobby and run site replace with the installation's name; the run-site
build refuses a purpose without it. The run site (`src/site/pages.ts`, every Run
page string in `src/site/run.json`, the domain in `deploy-site.json`) is a small
homepage whose action is Run <name>, `/run` and a not-found page:
`rer build --site` writes it to `dist/site`, `rer dev` serves it as `RER_SITE`,
and `rer deploy --site` publishes it (`--dry-run` prints the plan). Replace the
homepage with the product's own when it has one; see `HOMEPAGE-VARIANTS.md`.

The edition owns `rer-setup.json`, application branding and its installer
adapter. Keep one setup manifest and declare actual answers, defaults, managed
secrets, migrations, build targets, health checks and owner behavior there and
in the adapter. Setup must preserve existing local owner/data and exact private
settings on reruns. Never create a second owner or rotate secrets implicitly.

Local durable data lives in `.wrangler/state`; private settings default to
`.dev.vars` with mode 0600. Local export/import covers declared supported
resources and excludes owner/auth, outbox, private settings and transient
runtime state. Every first-party seed verifies local export/import/export
equivalence across its supported resources. Preserve applied migration history
and require forward migrations for schema changes. Remote transfer is supported
only when the adapter covers all required resources.

`deploy --dry-run` builds and validates locally, then reads target secret bindings without provider writes. Real
deployment uses the owner-account procedure and requires its private account
credentials, declared migrations and a real verified mail configuration. Local
verification does not establish hosted acceptance, remote health or mail
delivery. See `OPERATIONS.md`, `ONBOARDING.md`, `SEED-COMMAND-CONTRACT.md` and
`RUN-LOCALLY.md` for the implemented requirements.
