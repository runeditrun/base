# rer

<!-- BEGIN COLD RUN BUDGET -->
Allow roughly 500 MB–1 GB of downloads and 1–3 GB of disk space for a first run, including Node, rer, the app and its dependencies. The app and your computer can need more; later runs reuse downloads.
<!-- END COLD RUN BUDGET -->

`rer` is the Run Edit Run command. Install it once, then run `rer <verb>` in any
Run Edit Run checkout. Project commands normally use the checkout’s pinned rer.
An application Worker deploy uses the operator's launcher to isolate project code and complete the upload. The operator selects its destination and private installation state before the launcher opens the checkout.

For source authors, `rer adopt-edition` adds a recipe and lock to existing tracked
seed source while preserving copy/composition provenance.
`rer refresh-base --ref FULL_COMMIT` refreshes recorded Base copies. In a Git-backed refresh,
`rer refresh-base --copy PATH` uses the Base tag for the exact rer pin in
`package.json` when you omit `--ref`. Use the destination recorded in
`base-copies.json`. Base source comes from a temporary clone of
`https://github.com/runeditrun/base.git` unless the seed declares another source
or you pass `--base CHECKOUT`. Offline refresh requires `--offline --base CHECKOUT`.
Both verbs have effect-free `--help` and newline-delimited `--json` events.
Review source changes and run edition tests before committing. See the
[edition authoring guide](https://github.com/runeditrun/base/blob/main/export/EDITION-AUTHORING.md)
for adoption, refusal behavior, JSON fields and the original Base-checkout form.

`rer door clauses --write` syncs the shared agent requirements into a seed's
contract, preserving its judgments and its own specialist clauses, then runs
contract document generation and checking. `rer door clauses --check` reports
missing or stale requirements without writing; use `--cwd DIR` to select a seed.
Writing requires a `Shared duties (Base)` table and skips duties listed in its
`Base duty` column. Unlisted duties are synchronized as clauses; a missing table
refuses the write. The read-only check skips the same listed duties; without a
table it checks all thirteen clause definitions.
The CLI can sync a contract before runtime adoption; regenerate the seed's source lock last.
See [agent door adoption](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md#contract-clauses).

## Install

Start a seed from an empty folder, with or without Node:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh
"$HOME/.local/bin/rer" dev just-every/run-inkwell
```

The installer needs no Node: without Node 22 or later on PATH it installs a
private one for `rer` (see below). It edits no shell profile. The second step
uses the installed launcher directly, so it works in the same shell without
changing PATH: a child installer cannot change its parent shell’s PATH, and bare
`rer` needs `~/.local/bin` on PATH. When the PATH the installer saw lacks
`~/.local/bin`, its closing lines give one required step: the
`export PATH="$HOME/.local/bin:$PATH"` line to run now and add to your shell
startup file, or `rer cli path` (by its absolute launcher) for other shells.
To run a downloaded JavaScript tool, open its folder in the terminal and use
`"$HOME/.local/bin/rer" run --script ./tool.mjs` followed by its arguments.
For example, from Downloads the Oncall PagerDuty exporter runs with:

```sh
"$HOME/.local/bin/rer" run --script ./oncall-export.mjs pagerduty
```

`--script` uses the Node running `rer`, including the installer's private Node;
it needs no checkout, pnpm or separate Node installation. The file path is
relative to the current folder, or to `--cwd DIR` when supplied before
`--script`. Remaining arguments go directly to the file. A package script
(`rer run NAME`) continues to use the checkout's pinned Node and pnpm.
The app start also fits on one line:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-inkwell
npx -y @runeditrun/rer dev just-every/run-inkwell   # only with Node 22 or later on PATH
```

Each of these installs the user CLI, clones into `./run-inkwell`, install dependencies, set
up a local owner and start the app. Open the printed `RER_OPEN` link to sign in.
Use `setup <repo>` to stop after setup, or `install <repo>` to stop after
dependency installation; each prints the next command. The repo can be
`<owner>/<repo>`, a GitHub HTTPS URL (with or without `.git`), or a git URL.
`--dir DIR` chooses another folder. An existing clone with the same origin is
reused; any other non-empty folder is refused. Inside a checkout, the commands
without a repository work as before. Dev follows the usual terminal behaviour:
Ctrl-C stops a foreground app; without a terminal it returns once ready and
leaves the app running. The restart command includes `cd` into the checkout.

### Run a clone you have changed

To run a seed you cloned and edited, use the current launcher from the checkout,
not the rer version the checkout pins:

```sh
cd run-barrow                        # your clone, with your changes
npx -y @runeditrun/rer@latest dev    # or rer dev, after installing rer below
```

Keep `@latest` (or an exact version) in that command. Once the checkout's
dependencies are installed, `npx -y @runeditrun/rer` without a version finds
the checkout's own pinned copy first and runs that instead.

The launcher still runs the checkout's own pinned rer, adapter, lockfile and
Node, and adds what has been fixed since that pin: an exited build process that
PID 1 never reaps (a Codex Cloud container, `docker run` without `--init`), a
browser you started from inside the checkout, an answers file outside it.
The same holds for `setup`, `demo`, `build`, `verify` and the other checkout
verbs. `npx @runeditrun/rer@<pinned version>`, `pnpm exec rer` and
`node_modules/.bin/rer` run the old pin alone, without those fixes.

Install `rer` with one of these commands:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh  # user install in ~/.local/share/rer, launcher ~/.local/bin/rer; no Node needed
npx -y @runeditrun/rer@latest cli install         # the same user install, with Node 22 or later on PATH
npm install -g @runeditrun/rer                    # npm's own global layout, with Node 22 or later on PATH
```

`install.sh` is the file at the root of this package. It reads the version, the
tarball and its sha512 integrity from the npm registry (`npm_config_registry`,
default `https://registry.npmjs.org`; `RER_VERSION=X` pins an exact version,
otherwise the newest version npm has listed for at least 10 minutes, no newer than
`latest`: for minutes after a publish npm cannot serve the new one yet), checks the download's integrity, file count and size,
refuses archives with absolute paths, `..` entries, links or devices, then runs
the package's own `rer cli install`. A failed or refused download leaves the
version you had selected.

With no Node 22 or later on PATH, the script installs Node 22.20.0 from
`nodejs.org` into `~/.local/share/rer/runtimes` (under `XDG_DATA_HOME` when set),
verifies the tarball against that release's published `SHASUMS256.txt`, and
prints its location. The launcher uses this private runtime on later runs.
System Node is left alone. With no arguments, the installer prints an app-start
command using its absolute launcher. With a supplied command and no
`~/.local/bin` on PATH, it ends with the PATH line to run and keep, and
`rer cli path` shows the shell-specific line to make `rer` available in future
terminals. Only running that line changes a shell startup file; `rer` never edits one.
A re-run with the same build changes nothing; a different build keeps the
previous version and removes older ones. It refuses to replace a launcher it
did not write.

`rer --version` prints this rer's version; inside a checkout a second line
names the version the checkout pins, or says that its vendored copy is
unversioned (exported before copies recorded one).

`rer cli status` shows the version, the digest of the installed contents, the
install channel (`npx`, `script` or `npm-global`), the launcher, the install root
and every other `rer` on PATH. `rer cli uninstall` removes the launcher and the
install root it runs only; `~/.rer` (servers, jobs, Node runtimes) is untouched.
An npm global `rer` prints its `npm uninstall -g` command and leaves a user
install in place.

### Requirements

- macOS or Linux, on x64 or arm64. WSL2 counts as Linux.
- For `install.sh`: `curl`, `tar`, and `shasum` or `sha256sum` when it installs
  Node. macOS includes these tools.
- For the npm/npx install alternatives: Node 22 or later on PATH.
- Checkout commands acquire the checkout's pinned Node and pnpm when needed,
  in rer's own cache: neither goes on PATH. `rer run SCRIPT [ARGS]` runs a
  package.json script with them, so a project's `pnpm run X -- ARGS` is
  `rer run X -- ARGS`. `rer install` downloads no browser: the checkout's
  Playwright Chromium and headless shell download the first time a command needs
  them (`rer verify`, or `rer run` of a script that runs Playwright), or
  up front with `rer browser-install`. Downloads
  print progress. `rer doctor` lists browsers not downloaded yet, without
  counting them as a problem or downloading anything itself.

Not supported: native Windows (`install.sh` and `rer` say to use WSL2), and
`OPERATIONS.json` version 1 projects.

## Update

```sh
rer update               # the newest version npm has listed for at least 10 minutes
rer update --version X   # exactly X
```

`rer update` follows the way `rer` was installed. A user install (`npx` or
`install.sh`) downloads the version from the registry, checks it as `install.sh`
does and switches to it atomically, keeping the previous version and the same
channel; a damaged or mismatched download leaves the current version selected.
It says "already current" when the registry's version has the same contents. A
development build (`<version>-dev.g<sha8>`) moves to the release once that
version is published, and a different build of the same version counts as an
update. An npm global install runs `npm install -g @runeditrun/rer@X` for its own
prefix; when npm fails (for example, a prefix only root can write), `rer update`
exits non-zero with npm's message and the exact command to run.

In a terminal, `rer` checks the registry at most once a day and prints one line
when a newer version is published. It never prints in `--json` output or when
output is not a terminal, never delays a command by more than about 1.5 seconds,
and `RER_NO_UPDATE_CHECK=1` turns it off.

## Launch a checkout

```sh
rer dev
```

In a first-party checkout this is the whole launch. It installs dependencies when
`node_modules` is missing, incomplete (no `node_modules/.modules.yaml`, or an
install a launch started did not finish) or older than the lockfile, sets up a local owner
(`owner@<checkout-name>.test`) on the first free port from 8787 when the checkout
has never been set up (`--port N` picks the port), fills any setup answer the
seed declares a `localDefault` for in `rer-setup.json` (a literal, a generated
secret kept only in the checkout's private settings, or the chosen local
origin), starts the app and prints:

```
RER_READY http://127.0.0.1:8787
RER_SIGNED_IN owner@cradle.test
RER_OPEN http://127.0.0.1:8787/__dev/key#...
```

A seed that declares a run site prints one more line after those,
`RER_SITE http://127.0.0.1:8788`: a local preview of its static run site (its
marketing homepage, `/run` and docs) on the first free port above the app's. It
stops with the app.
Later, `rer setup --owner-email YOU` (or `--answers`) with the real owner
replaces that local owner in place and keeps all local data, saying so in one
line; a checkout whose database holds any other owner is still refused.
It never prompts and never re-runs setup on a checkout that is already set up. A
setup a launch started that was stopped or failed is run again by the next
`rer dev`, keeping the owner and origin it saved, unless a setup has finished
there since (for example your own `rer setup`). A checkout whose pin reports it is
not set up (`rer describe`'s `local.prepared`) but that already holds an owner
(`local.ownerSaved`, for example when a newer manifest requires another setting)
finishes setup keeping that owner and origin. A required setup answer with no value and no
`localDefault` stops the launch with exit 3 and setup's message naming it.

Inside a checkout `rer` acts on the nearest `OPERATIONS.json` at or above the
working directory; `--cwd DIR` names the project root itself, exactly as
`node scripts/rer.mjs` reads it.

From the parent of several seeds, use each checkout as the base for relative
file and directory options. These commands read a private answers file outside
the checkout and a deploy file inside it. Local setup requires
`MAIL_PROVIDER=development`, which keeps mail on this computer. Set
`MAIL_PROVIDER` in the command environment and omit it from the answers JSON.
With rer 0.2.194, `rer deploy --answers` rejects `MAIL_PROVIDER` in that file
with exit code 2.

```sh
MAIL_PROVIDER=development rer setup --cwd run-lamp --answers "$PWD/answers/lamp.json" --non-interactive
rer deploy --cwd run-lamp --env-file .rer/local/deploy.env --dry-run
```

Both files must be owned private regular files (mode 0600). A relative answers
path stays inside the checkout. When an older first-party pin cannot read an
absolute answers path, the launcher runs setup with the checkout's adapter. For release with an env
file, it also supplies the publication scanner for older first-party pins.
On Node 22.20, use a `--` separator before the package or script so Node leaves
`--env-file` for rer. Use `npx -y -- @runeditrun/rer@VERSION deploy …`,
`pnpm exec -- rer deploy …`, or `node -- scripts/rer.mjs deploy …`.

Without a terminal (an agent's shell tool) it returns as soon as the app is ready
and leaves it running, printing the server's private log path; in a terminal it
stays in the foreground and Ctrl-C stops it. `--detach` and `--foreground`
override the choice, and `--json` prints `progress` events and the ready event. A
first launch can take minutes: it prints a progress line at least every 30
seconds, and if the calling command is killed the launch carries on; run
`rer dev` again to reattach. A second `rer dev` reprints the ready lines.
`rer dev --stop` stops the server, or a launch still preparing (which then
reports that it was stopped), waits until every process they started has
exited and says what it stopped; if any is still running it exits non-zero
naming their PIDs.

Servers started through `rer` (`rer dev`, `rer preview`) get a 10-server limit and a 12-hour idle timeout
unless you set `RER_SERVER_LIMIT`, `RER_SERVER_IDLE_SECONDS` or `--idle-timeout`.
`RER_SERVER_LIMIT_FILE=PATH` names a file holding the limit as a positive integer,
read at every start; it overrides `RER_SERVER_LIMIT` and the limits running servers
recorded, so a fleet's one current value cannot be capped by an older run's
environment. An unreadable or non-integer file refuses the start, naming the file.
`rer` supplies them only to checkouts whose pinned copy applies lower defaults
or does not report its own (`rer describe` reports `defaults`), so a current
checkout never records a limit you did not set.
A start is never refused for machine load alone unless `RER_SERVERS_LOAD_THRESHOLD`
or `RER_JOBS_LOAD_THRESHOLD` is set. When the server load threshold holds a
checkout's first `rer dev` start, rer checks the load for up to 10 minutes and
reports it every 20 seconds. If the load stays above the threshold, rer names
the per-command override. The disk guard
measures installed `node_modules` and `.wrangler` (including local D1 state). It
requires twice those bytes plus 256 MiB, with a 1 GiB minimum, on the checkout,
the selected temporary directory (`TMPDIR`, then `TMP`/`TEMP`, then the OS
default), and the actual `RER_SERVERS_DIR` or home registry directory. A refusal
names the path and exact free and required bytes.
`RER_SERVERS_DISK_FLOOR_GIB=N` explicitly replaces this estimate (GiB, decimals
allowed, 0 disables the floor).

## The front door

```sh
rer door enable              # opt this computer in: port 8700, 10 servers, 12 hours idle
rer door add ~/review/*      # register checkouts; prints each http://NAME.localhost:8700
rer door status --links      # every checkout, its state, and sign-in links
```

One process on one port serves every registered checkout at
`http://NAME.localhost:PORT` (NAME is its folder name, unique and stable);
`http://localhost:PORT` lists them. A stopped checkout starts when you open it
in a browser and stops when idle; subresources, API calls and WebSockets never
start one. `rer door enable` stores the policy (`--port`, `--server-limit`,
`--idle-timeout`) and the `RER_*` variables in effect, so whoever later starts
the door cannot change what its checkouts run with. While it is enabled, `rer
dev` sets fresh checkouts up behind it; `rer dev --door` moves an existing one
(keeping its data), `rer dev --direct` moves it back, and `--port N` always
serves directly. `rer door start`, `stop`, `restart`, `disable` and `remove
NAME` do what they say; after a reboot or logout the door needs `rer door
start`. `rer door --help` has the details.

## Start from a seed

```sh
rer clone SEED [DIR]
```

clones the latest release the Run Edit Run catalogue
(`https://runeditrun.com/data/seeds.json`; `RER_CATALOGUE_URL` overrides it) lists
for that seed id: its repository at its release tag, into `./SEED` or `DIR`. It
checks that the tag is the commit the catalogue records, and removes the clone if
it is not. It refuses a folder under a dot folder such as `.rer/`, because a seed's
dev server can refuse to load its own source there, and names a plain folder
instead. It lists the seed's setup fields and defaults from `rer-setup.json`. A production deploy reports company settings that still use seed defaults. The checkout is on the release commit with no branch.

## Find what to launch

```sh
rer list [DIR] [--json]
```

lists the checkouts in a folder, newest change first, with their profile
(`first-party`, `independent` or `unsupported`), whether `rer dev` can launch
them, whether they are set up, and their running URL.

Independent projects (an `OPERATIONS.json` version 2 without a seed contract) run
their declared commands with `rer <verb> [-- args]`; zero-setup launching does not
apply to them. `OPERATIONS.json` version 1 is not supported.

## Package mode: a checkout that pins `@runeditrun/rer`

A checkout runs one of two copies of rer. In **vendored mode** it carries
`scripts/rer.mjs`, `scripts/base-cli` and `scripts/base-onboarding`, and `rer`
runs that copy. In **package mode** it carries none of them and pins this package
as an exact devDependency instead (`"@runeditrun/rer": "0.2.0"`, locked in
`pnpm-lock.yaml`): its `OPERATIONS.json` argv and package scripts are `rer VERB`,
which inside `pnpm run` is the pinned copy in `node_modules/.bin`, so
`pnpm install --frozen-lockfile && pnpm run build` needs no global `rer`. A global
`rer` normally hands each verb to the pinned package, launching included. Until
`node_modules` holds the pinned version (a fresh clone, or a pulled pin change),
commands that run project code install it first (the frozen `pnpm install`),
then run it; commands started at once share that one install. Help, version,
read-only `doctor`, and `release sign`, `release receipt` and `release keygen`
do not install dependencies. The release producer still bootstraps before it
runs project build or verification scripts.

A checkout pinned to an older rer would refuse a verb or flag added after its
pin (`Unsupported flag`), such as `rer signin --as` (0.2.173) or `signin --mail`
(0.2.155). For rer's own verbs that never run the seed's build, deploy or data
controller (`signin`, `size`, `refresh-base`, `browser-install`), when the launcher is newer than
the pin and the pin's command contract lacks the verb or a flag given, the
launcher runs that invocation with its own dispatcher. Install, setup, deploy,
dev and every other invocation stay the pin's (`ownEntry` in `checkout.mjs`);
`dev --as` on a pin from 0.2.123 to 0.2.168 is `launch/persona-pin.mjs`'s.
A newer launcher also handles `refresh-base --copy` without `--ref`. For `signin --mail` it uses the dedicated owner-only mail endpoint, including when the checkout pins rer 0.2.190. The deployed app must serve that endpoint.

### Isolated Worker deployment

`rer deploy` builds a checkout's code in an isolated container unless the operator chooses otherwise. Run in a checkout without that choice, a plain `rer deploy` (or `npx -y @runeditrun/rer@latest deploy`) refuses with exit 4. It loads no project code, builds and uploads nothing, and prints the route that checkout can take, with exact commands. Every path in the message is written out in full.

**Isolated first** applies when the checkout meets everything the isolated controller and build require. The controller checks the release's declarations: an owner claim with a setup token and owner mailbox declared as secrets, the Worker's own workers.dev origin, and no required dependency link. The route choice reads these with the same code. A declared `publicOriginSetting` (Base's `PUBLIC_ORIGIN`) keeps the workers.dev origin while it is unset or empty: the controller refuses only when the deploy's settings give it a value, and the route choice, which reads no settings, offers isolation. The build requires pnpm 10.12.4, committed source within 96 MiB, and a deploy hook that is rer's `ownerDeploy` (called directly or wrapped by the seed's own hook, which keeps its trusted pipeline; the route choice reads, as text and never running them, the adapter and the checkout module its `deploy` hook is imported from) with a literal owner bootstrap (its `path` defaults to `/auth/bootstrap`, as in the build) or Base's default one (an adapter built with `operatorInstaller` that declares no owner hook of its own; the controller supplies the owner's display name). For Spool run from `~/run-spool`, the printed commands look like this:

```sh
(umask 077 && mkdir -p ~/.rer/deploy-control/spool-production && cp ~/run-spool/deploy.json ~/run-spool/rer-setup.json ~/.rer/deploy-control/spool-production/ && printf '%s\n' '{"project":"just-every/spool","environment":"production","worker":"spool-production","ownerPath":"/auth/bootstrap","returnTo":"/","mailOffSignIn":"rer signin","limits":{"cpu_ms":30000}}' > ~/.rer/deploy-control/spool-production/target.json && printf '%s\n' CLOUDFLARE_ACCOUNT_ID= CLOUDFLARE_API_TOKEN= OWNER_EMAIL= MAIL_PROVIDER=none > ~/.rer/deploy-control/spool-production/settings.env)
# then put your values after each = in settings.env
RER_DEPLOY_CONTROL=~/.rer/deploy-control/spool-production rer deploy --cwd ~/run-spool --env-file ~/.rer/deploy-control/spool-production/settings.env --dry-run
RER_DEPLOY_CONTROL=~/.rer/deploy-control/spool-production rer deploy --cwd ~/run-spool --env-file ~/.rer/deploy-control/spool-production/settings.env
```

The first line copies the checkout's `deploy.json` and `rer-setup.json` into a private control folder outside it, which approves them. It writes `target.json` and a 0600 `settings.env`. `target.json` holds the checkout's own project, the environment (production, or `--environment`), the Worker rer derives from them, the owner route from the checkout's hook, mail-off sign-in, and the CPU limits from its `wrangler.jsonc` or `wrangler.json`. The message names each value `settings.env` needs. These are the Cloudflare account ID, an API token with the permissions this declaration uses, and each required setting that setup does not generate, such as the owner's email. Secrets the operator makes up are described as a long random value. `MAIL_PROVIDER=none` deploys with outbound mail off, and the owner signs in with `rer signin`; rer also writes `none` under any other name the release reads its mail provider from, such as Pencil's `PENCIL_MAIL_PROVIDER`. The plan line makes no Cloudflare request. The deploy line uploads, claims the app for the owner and prints its address. The message ends with the operator-trusted alternative for the same checkout.

**Operator-trusted first** applies to any other checkout. The message gives one clause saying why isolation is not offered, for example: "its committed source is 112.3 MiB, over the isolated build's 96 MiB limit"; "its deploy hook is not rer's ownerDeploy with a declarative owner bootstrap"; "its setup declares no owner claim"; "it has no root deploy.json". It then prints the settings-file line, names every input that route asks for, and gives the plan and deploy lines with `RER_DEPLOY_TRUST=operator-trusted` on those two invocations only. Those lines also carry the owner's display name as `displayName=Owner`, under the name the checkout's installer reads. Replace `Owner` with the owner's name. An older pinned rer then deploys without stopping to ask for it. A release with its own deploy hook also gets the inputs its `OPERATIONS.json` documents in `requiredEnvironment` and `environmentSources`, and the link to its `deployGuide`. Lamp's custom domains and page settings are an example. An input naming the deploy environment, such as Mango's `MANGO_DEPLOY_ENV`, is filled with the environment this deploy targets, and a second Cloudflare account for a release's own controller job (`CF_*_ACCOUNT_ID`, `CF_*_API_TOKEN`) is listed as optional.

Some runs already belong to someone else's choice of isolated deploy: a Business grant (`RER_BUSINESS_GRANT`, as in `rer business run` and managed hosting), a caller-chosen `RER_DEPLOY_CONTROL`, or an expected deploy (`RER_DEPLOY_EXPECTED`, `--expect-release`). In those runs rer prints no operator-trusted command anywhere, in neither text nor JSON. It prints the isolated route where the release has one; under a grant, the run's lease reaches Cloudflare, so no Cloudflare keys are asked for. If Docker is missing, it says to start Docker Engine and rerun the same command. A release that cannot deploy isolated yet gets the one-clause reason and is told to report it to whoever runs the deploy. This changes only what rer prints. Whether operator-trusted mode runs under a grant is unchanged.

With `--json`, the error event carries the same commands and names as `nextSteps`: `route`, `isolationUnavailable`, `prepare`, `settings`, `inputs`, `optional`, `control`, `isolated` and `trusted`.

Isolated deploy needs a launcher installed outside the source checkout: the `rer` that install.sh or `rer cli install` installed, or `npx -y @runeditrun/rer@latest`. It also needs Docker Engine on a local Unix socket. The launcher reads committed source and provisions the pinned Node 22.20.0 image and public npm tarballs. It then runs pnpm 10.12.4, the dependency scripts and the project's deploy preparation inside a network-disabled Linux container, and installs dependencies there itself. Keep the control folder for later updates and removal. It holds the deployment receipts.

**Owner migration ledgers.** A seed whose database has SQL beyond its Wrangler `migrations_dir`, with its own permanent ledger table, declares it on the `d1` entry: `"d1": [{"binding": "DB", "ownerMigrations": [{"directory": "migrations/ext", "ledger": "lamp_ext_migrations"}]}]`. The directory is relative to the product directory, and the ledger is an SQL identifier other than `d1_migrations`; neither may repeat. The isolated build packages the directory's `.sql` files by name beside the core migrations, and the deploy applies each ledger's pending files after the core ones, each file together with its row, into a table of the shape Base's owner-migrations runner gets from Wrangler (`id`, `name`, `applied_at`). An installation that moves between operator-trusted and isolated deploys keeps one history per ledger and never runs a recorded file again. A ledger row naming a file the build lacks stops the deploy before any write. `--expect-release` and `expected-deploy.json` record each of these files under its ledger.

Some isolated refusals come after the build. Each one names its next step:

- The build declares a different owner route or Worker limits from `target.json`. The refusal names the values the build declared and the `target.json` edit that approves them.
- The checkout cannot be built or claimed in isolation after all. The refusal prints the operator-trusted command for that checkout. Examples are a deploy hook that needs credentials or uploads by itself, an owner bootstrap that is not declarative, or a missing owner claim.
- Docker is not running. Start it and rerun, or use the operator-trusted command the refusal prints.

**A companion public Worker.** A product that serves two hostnames from one build, such as Lamp's public page beside its operator app, declares one in `deploy.json`: `"publicWorker": {"suffix": "page", "hostSetting": "LAMP_PAGE_HOST", "appHostSetting": "LAMP_APP_HOST", "serviceBinding": "PUBLIC_PAGE_WORKER"}`. rer then deploys two Workers, both on workers.dev: the app Worker `<project>-<env>` and the page Worker `<project>-<suffix>-<env>` (`lamp-page-production`). `target.json` approves the page Worker by name (`"publicWorker": "lamp-page-production"`), and the printed first line writes it. Both Workers get both host settings, as hostnames (`lamp-page-production.<subdomain>.workers.dev`). The app Worker binds the page Worker as the `serviceBinding` service. The page Worker runs the same build with the app's storage, its vars and its declared secrets except the setup token; its Durable Object bindings name the app Worker (`script_name`), and it has no Cron triggers, queue consumers or Durable Object migrations. Only the app Worker takes the owner claim. On a first install rer uploads the page Worker's modules first, so the app can bind it, then the app, then the page with its bindings. The deployment record holds both, and `deploy --remove --yes` removes the page Worker first. A secret change (`--set-secret`, `--unset-secret`, `--rotate-secret`) refuses a secret the page Worker holds, and installation-key rotation refuses for such a declaration, since they change the app Worker only; a declared `turnstile` widget cannot be combined with `publicWorker`. Retiring the setup token after the claim is unaffected.

The operator can also write the control folder by hand. Select the project, Worker, bindings, owner route and environment independently of the submitted build. For example, an operator can deploy a survey application to a separate preview Worker.

```json
{
  "sourceProject": "example/survey",
  "project": "example/survey-preview",
  "worker": "survey-preview-check",
  "environment": "check",
  "ownerPath": "/auth/bootstrap",
  "returnTo": "/setup",
  "mailOffSignIn": "rer signin"
}
```

The approved deploy declaration names `target.project`. The source declaration may name `sourceProject`. Every other field must match. If the Worker uses explicit limits, include its approved `limits` in the target. A brand or first-run configuration used by the answers file needs its approved source JSON under the same relative path in the control directory.

```sh
RER_DEPLOY_CONTROL="$control" "$launcher" deploy --cwd "$source" --environment check --non-interactive --env-file "$settings" --answers "$answers" --dry-run
RER_DEPLOY_CONTROL="$control" "$launcher" deploy --cwd "$source" --environment check --non-interactive --env-file "$settings" --answers "$answers"
```

Use absolute paths outside the checkout for the private settings and answers files. Supply Cloudflare credentials only to the real deploy. The launcher supplies the hook with the selected public mail provider and approved public branding. It accepts a hook that builds through the public `ownerDeploy` factory and returns its prepared product. A self-uploading hook, a secret-dependent policy, or a function that claims the owner requires a different contract. Use a public preparation hook and declarative bootstrap for outside-authored source. Use the same control directory and `deploy --remove --yes` for removal.

#### Binding the deploy to a signed build

A signed release can carry a deployment-build attestation (`documents/DEPLOYMENT-BUILD.json`, schema `runeditrun/deployment-build@1`): the publisher's record of every Worker module, asset, migration, limit and the declaration that this isolated build produces from the tagged source. Before deploying, verify it and record what this installation will upload:

```sh
RER_DEPLOY_CONTROL="$control" "$launcher" deploy --cwd "$source" --environment production --env-file "$settings" \
  --expect-release "$signed_release_dir" --anchors "$anchors"
RER_DEPLOY_CONTROL="$control" RER_DEPLOY_EXPECTED=required "$launcher" deploy --cwd "$source" --environment production --env-file "$settings" --non-interactive
```

`--expect-release` verifies the signed release directory with the anchors file, requires the checkout to be its committed source, rebuilds with no installation inputs and requires the attested files exactly, and requires the rebuilt deployment payload to have the digest and size the attestation signs for its Release asset (`rer-deployment-artifact-<tag>.json`). That payload covers the whole build, including each migration's reviewed rewrites (`migrations/rewrites.json`), which decide what already-applied D1 history the deploy accepts. It then builds this installation's brand companion (`$settings.brand.json`) and first-run inputs, and writes `expected-deploy.json` into the control directory. It needs Docker but no Cloudflare credentials, and makes no provider request. `--anchors-environment test` accepts a test-signed release for qualification; the record names the anchors environment it was verified with.

While `expected-deploy.json` is present, the isolated deploy refuses a different checkout, environment, Worker, brand or first-run input before building, and refuses any prepared module, asset, migration, limit or declaration that differs from the record before its first provider write. Each recorded migration carries the digest of its SQL and the sorted digests of the earlier bytes its reviewed rewrites accept, so a product that would accept different applied history is refused. Records written by an earlier candidate format (`runeditrun/expected-deploy@1`) are refused; prepare them again. Without the file, deploys behave as before. `RER_DEPLOY_EXPECTED=required` makes the record mandatory: a missing or invalid record is refused before any build or provider request, and the variable never runs an operator-trusted deploy. Keep `expected-deploy.json`, the release's payload asset and the brand companion with the installation's put-back records.

### Isolated static Site deployment

Use the operator-installed launcher for `deploy --site --cwd "$source"`. The source must be the root of an ordinary Git checkout with a declared static Site and a supported frozen pnpm lock. Inside the isolated guest the checkout's pinned rer loads its Site adapter, builds the pages and returns the public asset bytes. The operator's launcher constructs the assets-only Worker, its redirect and its Custom Domain requests.

Prepare a private control directory outside the checkout with these inputs.

| File | Source and contents |
| --- | --- |
| `anchors.json` | The operator's current production rer publisher anchors. |
| `release.dsse.json` | The signed rer release statement for the repository, project, commit and tree. |
| `site-event.json` | A fresh operator record for this job. Include the canonical GitHub repository URL, `ref`, job commit `sha`, independently resolved `mainSha`, `eventName` and `jobEnvironment`. Obtain these from the authenticated runner and repository service before running project code. |
| `site-target.json` | The operator's eligible revision and permitted deployment. Include `repository`, `source: {sha, tree}`, `lockSha256` for the committed pnpm lock, `eventName`, `jobEnvironment`, `project`, rer `environment`, Cloudflare `accountId`, `compatibilityDate`, `worker` and the exact ordered `hostnames` array containing the apex and its www hostname. |

Both the job SHA and the independently observed tip of `refs/heads/main` must equal the approved signed commit. Provision the job record per invocation under operator custody. A record from a prior run cannot establish eligibility for a new job. The controller checks the signature against the production anchors, reconstructs the Git object identities and checks the frozen lock before passing any source to the build guest.

```sh
RER_DEPLOY_CONTROL="$control" "$launcher" deploy --site --cwd "$source" --dry-run --json
```

The dry run returns `site.manifest` and its SHA-256. The manifest binds the source, lock, target account, installed Worker module, plan and each asset's path, content type, size and SHA-256. Independently verify the build and approve that digest in `site-target.json` as `manifestSha256`. An apply rebuilds and checks all inputs again. Supply the provider credentials only to the operator invocation. The existing Site deployer checks ownership before upload, attaches the two Custom Domains and reads back the result.

```sh
RER_DEPLOY_CONTROL="$control" "$launcher" deploy --site --cwd "$source" --json
```

For disconnected preparation, set `offlineDependencies: true` in the target. Preload the pinned Docker image and place the locked public registry tarballs for the image architecture, including pnpm 10.12.4, in `tarballs/` inside the control directory. Name each file by the lowercase hexadecimal SHA-512 of its compressed bytes. The provisioner verifies each file with the lock's integrity and runs with networking and image pulls disabled. The build guest runs the frozen install and renderer with networking disabled in both modes.

### Operator-trusted deployment

For a checkout and installed dependencies the operator explicitly trusts, setting `RER_DEPLOY_TRUST=operator-trusted` on that invocation enables the legacy credentialed hooks. Keep this setting out of shell profiles and outside-code automation. A release signature alone does not select it. Secret changes (`--set-secret`, `--unset-secret`, `--rotate-secret`) need this mode.

```sh
RER_DEPLOY_TRUST=operator-trusted displayName=Owner rer deploy --cwd ~/run-uptime --env-file ~/.rer/deploy-control/uptime-monitor-production/settings.env --dry-run
```

A repository's own CI deploys its own code in this mode without the setting. When `rer deploy` runs in GitHub Actions on a `push`, `workflow_dispatch`, `schedule` or `release` event, from a workflow file of that repository, in the repository actions/checkout made at `GITHUB_WORKSPACE`, whose commit is `GITHUB_SHA` (and `GITHUB_WORKFLOW_SHA`) and holds the deployed project's `OPERATIONS.json`, `package.json` and adapter unchanged, the workflow that holds the token and the code it deploys are one commit, so rer takes the trusted route and says so on stderr. This is how a seed's Run site and Run demo workflows (`pnpm exec rer deploy --site`, `--demo`) deploy. Pull-request and comment events, a checkout of another commit or repository, a folder in the workspace the commit does not hold, a Business grant, `RER_DEPLOY_CONTROL`, an expected deploy and any `RER_DEPLOY_TRUST` the caller sets are decided as without it; `RER_DEPLOY_TRUST=isolated` with a control folder isolates such a run.

When `RER_DEPLOY_CONTROL` is exported in the shell, unset it for that invocation (`env -u RER_DEPLOY_CONTROL RER_DEPLOY_TRUST=operator-trusted rer deploy …`). A set control folder always selects isolated deploy. The refusals in [Isolated Worker deployment](#isolated-worker-deployment) print this line with the checkout's own path.

In explicitly trusted mode on a first-party checkout pinned to an older rer, the current launcher runs its
Worker deploy controller when the adapter uses the pinned package’s plain
`ownerDeploy`. The seed supplies the adapter and build dependencies. A custom
deploy hook, including one that wraps `ownerDeploy`, runs with the pin.

The routed controller reconciles the seed’s Cron Triggers. On a computer
connected to a Business it asks for day-one relay mail, or deploys with mail off
when the seed signs its owner in without it. From pin 0.2.138 on, which first
requested a Business sender, it does so on every deploy, as the pin did. Below
0.2.138 it asks only on the first deploy, before the Worker exists: every
released seed pinned there already sends through the relay. If the first request
returns no sender, rer reports why. The usual production sign-in checks then
run with the seed’s own mail settings and any approved Auth SSO install. A
Worker such a pin already deployed keeps the mail it holds, and no mail secret
the owner did not supply is written; to move it to the relay, pass its answer in
an owned 0600 file with `--env-file FILE`. For pins
before 0.2.153 the launcher also handles a secret change with literal
`MAIL_PROVIDER=rer` or one naming `MAIL_RELAY_URL` or `TEXT_RELAY_URL`.
Use the current launcher as the deploy child of `rer business run --grant … --`.
The checkout’s `node_modules/.bin/rer` runs its installed pin.

For Cloudflare Email Sending, give `rer deploy --env-file FILE` the
`MAIL_PROVIDER` and `MAIL_FROM` settings from a ready `mail.domain` answer.
Set `MAIL_SEND_EMAIL` to the answer's exact
`binding.wrangler.send_email` array as one line of JSON. The deploy uses the
sender and recipient restrictions together and needs no mail API key.
A credentials-only retry can reuse the recorded grant. The uploader compares
both allowlists with the live Worker before writing. Adding senders or recipients,
or removing a recipient limit, requires the complete current answer. An explicit
`MAIL_PROVIDER=none` removes a committed `EMAIL` binding from the upload.
For email sign-in, a destination allowlist must include the first owner's resolved
mailbox, or the active claimed mailbox on a redeploy. A configured Auth SSO
route follows the usual link approval and status checks.

For `business run --grant G -- npx -y --cache CACHE @runeditrun/rer@VERSION …`,
rer checks the local install and the selected npm exec cache for that exact
launcher when PATH selects npm's own `npx` and its Node interpreter is already
running rer. A match runs the verified entry directly with Node, even when npm
has pruned its registry metadata. Dependency
installers keep their own network settings. A Cloudflare grant's local setup, dry-run and preview share
one job slot in the checkout's private `.seed/jobs` directory. Each checkout
inherits the caller's load and memory limits.

With a folder home, preview can reuse a completed Chromium installation in the
account's Playwright cache. Rer selects the checkout's expected platform path,
revision and browser kind, then checks the copied executable's version before
publishing it in the private cache. An explicit `PLAYWRIGHT_BROWSERS_PATH` selects the owner's
cache as usual.

Every dependency install, `rer release`'s included, receives an allowlisted
environment: the shell, locale, terminal and temporary-folder variables, `CI`,
`TZ`, `SSH_AUTH_SOCK`, `NODE_OPTIONS`, `NODE_EXTRA_CA_CERTS`, `XDG_*`, proxy
settings without their user:password, and `npm_config_*`, `PNPM_*`,
`COREPACK_*` and `RER_*` settings that carry no credential by name or value.
No other variable reaches the package manager or a dependency's build script.

Heavy package scripts wait for this computer's job queue with
`rer queue NAME -- COMMAND [ARGS]` (in vendored mode,
`node scripts/base-onboarding/queued-entry.mjs NAME -- COMMAND`).

`rer check --profile first-party` accepts either mode. In package mode it asks for
the exact devDependency (`SC-13.package.pin`), its lockfile entry
(`SC-13.package.lockfile`), no vendored copy (`SC-13.package.vendored.*`) and `rer
VERB` targets and aliases (`SC-02.target.*`, `SC-02.alias.*`); in vendored mode for
the copy and its recorded inventory, as before.

Convert a vendored seed from a Base checkout with

```sh
node scripts/export-cli.mjs --to-package SEED_ROOT [--version X]
```

(the default version is the latest published one, read with the seed's own npm
configuration). It refuses, listing them, when the vendored copy differs from its
recorded inventory: carry those edits with `pnpm patch @runeditrun/rer` once
converted, or upstream them to Base. Otherwise it pins and locks the package
(`pnpm install --lockfile-only`), rewrites imports into the copy to the exports
below (anything else to `@runeditrun/rer/internal/PATH`, which promises nothing
beyond the pinned version), rewrites the package scripts and `OPERATIONS.json`
argv to `rer VERB` and the delivery operations (`rer-project.json` and the
`scripts/delivery/base/packaging.json` it is generated from), the shell scripts
they and CI workflows run, and workflow lines to `pnpm exec rer VERB` (a frozen
`pnpm install` first where nothing has installed yet), drops the copy's own records from `base-copies.json` (the
app-runtime copies it records stay as they are), removes the copy and lists every
line that still names it. A later refresh is a version bump:
`pnpm add -D -E @runeditrun/rer@X`.

### Exports

| Import | What it gives | Vendored path it replaces |
| --- | --- | --- |
| `@runeditrun/rer/adapter` | `commandAdapter` | `scripts/base-cli/cli/adapter.mjs` |
| `@runeditrun/rer/deploy` | `ownerDeploy` | `scripts/base-cli/cli/deploy.mjs` |
| `@runeditrun/rer/portability` | `localPortability` | `scripts/base-cli/cli/portability.mjs` |
| `@runeditrun/rer/portability-migrations` | `nativeMigrationPreflight`, before an adapter's Wrangler apply (contract in `modules/portability/README.md`) | `scripts/base-cli/cli/portability-migrations.mjs` |
| `@runeditrun/rer/errors` | the CLI's error helpers | `scripts/base-cli/cli/errors.mjs` |
| `@runeditrun/rer/jsonc` | JSONC reading | `scripts/base-cli/cli/jsonc.mjs` |
| `@runeditrun/rer/parse`, `/scheduled` | CLI argument parsing, scheduled-job helpers | `scripts/base-cli/cli/parse.mjs`, `scheduled.mjs` |
| `@runeditrun/rer/dev-identity` | dev identity helpers | `scripts/base-cli/cli/dev-identity.mjs` |
| `@runeditrun/rer/size-fixture` | `compileFixture(declaration, 'small' or 'large', { now, ownerEmail })`: a `size-check.json` shape as the ordered `[{name, sql, params}]` statements `rer size` runs on local D1 (the fleet runner's statements format), for seeding real D1 with the same rows | `scripts/base-cli/cli/size/fixture.mjs` |
| `@runeditrun/rer/operator-installer` | `operatorInstaller`, `developmentTarget`, `previewTarget` | `scripts/base-onboarding/operator-installer.mjs` |
| `@runeditrun/rer/local-installer` | `localInstaller` | `scripts/base-onboarding/adapter.mjs` |
| `@runeditrun/rer/operator-install` | `installOperator` | `scripts/base-onboarding/operator-install.mjs` |
| `@runeditrun/rer/operator-prerequisites` | `operatorPrerequisites` | `scripts/base-onboarding/operator-prerequisites.mjs` |
| `@runeditrun/rer/local/state` | `selectLocalState` | `scripts/base-onboarding/local/state.mjs` |
| `@runeditrun/rer/local/build` | local build step | `scripts/base-onboarding/local/build.mjs` |
| `@runeditrun/rer/state`, `/commands` | onboarding state and command runners | `scripts/base-onboarding/state.mjs`, `commands.mjs` |
| `@runeditrun/rer/local/environment`, `/local/files`, `/local/operation`, `/local/recovery` | local setup helpers | `scripts/base-onboarding/local/*.mjs` |
| `@runeditrun/rer/private-files` | private file helpers | `scripts/base-onboarding/private-files.mjs` |
| `@runeditrun/rer/adapter-settings` | adapter settings helpers | `scripts/base-onboarding/adapter-settings.mjs` |
| `@runeditrun/rer/adapter-auth`, `/adapter-hosting` | adapter auth and hosting helpers | `scripts/base-onboarding/adapter-auth.mjs`, `adapter-hosting.mjs` |
| `@runeditrun/rer/process-diagnostics` | process diagnostics | `scripts/base-onboarding/process-diagnostics.mjs` |
| `@runeditrun/rer/process-cleanup`, `/process-scope` | process cleanup and scope | `scripts/base-onboarding/process-cleanup.mjs`, `process-scope.mjs` |
| `@runeditrun/rer/failures`, `/redaction` | failure and redaction helpers | `scripts/base-onboarding/failures.mjs`, `redaction.mjs` |
| `@runeditrun/rer/setup-manifest`, `/setup-schema` | setup manifest loading and its JSON schema | `scripts/base-onboarding/setup-manifest.mjs`, `schema/SETUP.schema.json` |
| `@runeditrun/rer/production-runtime`, `/production-modules` | production runtime helpers | `scripts/base-onboarding/production-runtime.mjs`, `production-modules.mjs` |
| `@runeditrun/rer/queued-entry` | the job-queue entry | `scripts/base-onboarding/queued-entry.mjs` |
| `@runeditrun/rer/archive-output` | `archiveOutputGuard` (with types) | `scripts/base-onboarding/archive-output.mjs` |
| `@runeditrun/rer/launcher` | the browser installer launcher | `scripts/base-onboarding/launcher.mjs` |
| `@runeditrun/rer/installer-server` | the browser installer's server (installer journeys) | `scripts/base-onboarding/server.mjs` |
| `@runeditrun/rer/server-resources` | managed server resource readings (runtime journeys) | `scripts/base-cli/cli/server-resources.mjs` |
| `@runeditrun/rer/operations` | OPERATIONS describe and check | `scripts/base-cli/operations/operations.mjs` |
| `@runeditrun/rer/modules/portability`, `/catalogue`, `/cli`, `/cli-options`, `/files`, `/format`, `/http`, `/import`, `/journal`, `/legacy-safety`, `/migration-history`, `/storage` | portability module | `scripts/base-cli/modules/portability/*.mjs` |
| `@runeditrun/rer/modules/release/export`, `/publication-scan`, `/source`, `/signature` | release export, publication scan and shared signature verifier | `scripts/base-cli/modules/release/*.mjs` |
| `@runeditrun/rer/modules/deploy-kit/owner`, `/owner-cli`, `/prepare`, `/provider` | deploy kit | `scripts/base-cli/modules/deploy-kit/*.mjs` |
| `@runeditrun/rer/modules/operator-auth`, `/dev`, `/dev-admission`, `/accounts/native`, `/identity/email-link` | operator auth | `scripts/base-cli/modules/operator-auth/index.mjs`, `dev/index.mjs`, `dev-admission.mjs`, `accounts/native.mjs`, `identity/email-link/index.mjs` |
| `@runeditrun/rer/modules/import-kit/d1` | asynchronous D1 import, reviewed reversal-policy conversion and preserved-undo preview (TypeScript Worker entry) | `scripts/base-cli/modules/import-kit/src/d1/index.ts` |
| `@runeditrun/rer/modules/import-kit/door` | reviewed operator and grant intake, plan, apply, reconciliation and Undo (TypeScript Worker entry) | `scripts/base-cli/modules/import-kit/src/door/index.ts` |
| `@runeditrun/rer/modules/erasure/fence` | erasure fence statements | `scripts/base-cli/modules/erasure/fence.mjs` |
| `@runeditrun/rer/modules/owner-claim`, `/modules/dependencies` | owner claim, dependency links | `scripts/base-cli/modules/owner-claim/index.mjs`, `dependencies/index.mjs` |
| `@runeditrun/rer/internal/PATH` | any other package file, for tests | `scripts/base-cli/PATH`, and `scripts/base-onboarding/PATH` with PATH under `onboarding/` |

### D1 import kit

In a TypeScript Worker with `nodejs_compat`, import the D1 API from the package:

```ts
import {
  convertD1ReversalPolicy,
  previewD1PreservedUndo,
  d1ReversalPolicyConversionSchema,
} from '@runeditrun/rer/modules/import-kit/d1';
```

This is a TypeScript source entry for the Worker's bundler. Node's built-in type
stripping does not compile TypeScript dependencies inside `node_modules`; a Node
consumer must compile or bundle the entry with TypeScript support too. The package
includes its shared D1 transport and D1 runtime dependencies, without the synchronous
SQLite engine, optional readers or import UI.

Apply the additive `d1ReversalPolicyConversionSchema` in a new numbered migration
before converting an existing strict job; never rewrite an applied migration.
Preview the completed or undoing job with its current authorized context, review
the dispositions, then pass that preview's `reviewedFingerprint` to
`convertD1ReversalPolicy(jobId, context, { to: 'preserve-conflicts',
reviewedFingerprint })`. Preview is read-only. Conversion requires current undo
authority and preserves custody; repeated conversion refuses. Native adapters must
supply the complete dependency observations and guards described in the packaged
`modules/import-kit/src/d1/README.md`. Use `readD1ImportUndoReport().outcome` for the
later result (`undone` or `compensated`). This entry first ships in a supplying
release after rer 0.2.77; adopters still need their own public-door proof.

## Verbs

In a checkout, `rer VERB --help` lists its command flags:

`install`, `setup`, `dev`, `preview`, `build`, `verify`, `reset --yes`, `deploy`,
`export`, `import`, `doctor`, `describe`, `check`, `release`,
`release sign`, `release receipt` and `release keygen`.

`rer size` checks statement size against D1's limits: it fails a statement at 90
FROM items (counted with every CTE and view reference expanded) or expression
depth 90, where D1 refuses at 100 and local SQLite and Miniflare accept both.
With no flags it checks every view and trigger statement of the build's D1
migrations; `--migrations DIR` names a migrations directory instead, and
`--statements FILE` checks a statements file (`{"statements":[{"name","sql"}]}`)
against that schema. It runs in any checkout, needs no account, and exits 1 on
any failure, 0 otherwise and 3 with no build and no `--migrations`. `rer verify`
ends with the same check, inside its own job-queue slot, and fails exactly when
`rer size` would. With a `size-check.json` (or `--declaration FILE`, a
declaration kept outside the checkout) it also builds the declared shape at a
small and a large size on local D1, runs every declared flow on each through a
rows-read meter and fails a flow that passes its ceiling, reads more at large
than at small by over 10 percent plus 200 rows, answers the wrong status, has a
statement refused by local D1 or runs a statement at 90 FROM items or depth;
`--write-statements DIR` writes the statements each size ran in the fleet
runner's format. Without a `size-check.json`, verify's step checks the schema
objects and prints `Size check: undeclared (no size-check.json).` A checkout
without a seedContract runs it from the declaration's `build.wrangler` and
`build.deployDeclaration` and never forwards to a declared argv; its owner
persona needs an owner claim in `rer-setup.json` or `verification.owner` in
`agent-surface.json`.

`rer browser-install [--cwd DIR] [--json]` provisions Playwright's `chromium` and
`chromium-headless-shell` builds for the exact Playwright version pinned in the
checkout (`package-lock.json`, `pnpm-lock.yaml` or `package.json`, without
requiring `node_modules`). If no Playwright pin is found, it exits 3 naming the
files and packages it checked. It honours `PLAYWRIGHT_BROWSERS_PATH` (or
Playwright's default shared cache) and always sets `PLAYWRIGHT_SKIP_BROWSER_GC=1`
so other seeds' builds in the same shared path survive. Already-installed builds
are a fast no-op; `--json` prints `{version, browsersPath, installed, skipped}`.

Anywhere: `rer browser-install`, `rer clone SEED [DIR]`, `rer list [DIR]`, `rer cli status|install|uninstall`, `rer update`,
`rer queue NAME -- COMMAND`, `rer --version` and `rer --help`.

Licence: MIT.

First-party commands acquire the exact `packageManager` pnpm pin when PATH lacks
it, verify its registry sha512 integrity and cache it under `$HOME/.rer/pnpm`.
The verified tool's version check keeps three attempts. Their 10, 20 and
30 second deadlines scale with one-minute load per CPU, up to four times.
If the check fails, rer reports what pnpm did and the final attempt's deadline.
No global package manager installation or sudo is needed. Independent projects
continue to run their declared commands with their own tools. Server and job
state default to `$HOME/.rer/servers` and `$HOME/.rer/jobs`; supplied
`RER_SERVERS_DIR` and `RER_JOBS_DIR` take precedence and are passed to older pins.

## Inspect local business signals

`rer business scan [DIR...] [--json]` scans the current directory or the named
local directories without installing dependencies, executing project code or
using the network. It works outside RER checkouts. Both forms print one JSON
document: `{schema: "rer-business-signals/1", source: "local", signals: [...],
withheld: N}`. Signals identify package, environment, CI, infrastructure and
configuration names with a relative `locator`, repository basename `repo`,
`class` (`live-use` or `trace`) and `observedAt`.
Identical `(kind, value, repo, class)` signals are emitted once with an occurrence
`count` and the first matching `locator`. `secret-file` signals remain separate
for each path, preserving each file's size and modification time.

Config keys come only from JSON (including JSONC), YAML and TOML files in
configuration directories or with known config filenames.
Data in tests, fixtures, locales, translations, samples and exports, along with
lockfiles and generated output, contributes no config keys. The document's
`configKeyLimit` declares the maximum distinct key paths per file (currently
200). JavaScript and TypeScript config files are not read or parsed;
dependencies still come from manifests.

Only names leave the scanner. Secret files are never opened and contribute
`secret-file` metadata (filename, path, size and modification time).
Sensitive-looking outbound names are dropped and counted in `withheld`.
Symlinks, generated outputs and dependency trees are skipped; unsupported
formats and syntax may yield no signals.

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

## Business device commands

Run `rer join` on the Mac or Linux computer with Git, Python 3, Node 22 or later, and Claude Code or Codex signed in. Enter the one-use code from the Business Setup page at the hidden prompt. Rer makes a private company folder under `~/Run Edit Run/`, pairs this computer and starts a user LaunchAgent or systemd service. The service uses your existing agent sign-in and starts sessions as your OS user. It can work whenever your computer and user service manager are running. To remove it, disconnect the computer in Business Settings or run `rer business disconnect` from the company folder.


`rer business connect --business ID [--origin https://app.runeditrun.com] [--timeout 30] [--agent claude|codex|pool|other]`
starts a pairing on this computer and prints two fixed lines first:

```text
Code: WDJB-MJHT
Approve at: https://app.runeditrun.com/business/ID/pair#WDJB-MJHT
```

Take the Business ID and origin from the Business Connect page's prompt. Show
the owner both lines exactly as printed. The owner opens the link signed in as
an owner of that Business, checks the code against this computer and approves
there. No code or confirmation number needs to come back through chat. The
code travels in the link's fragment, so it is not sent in a request URL.

Connect never prompts or requires a TTY. It checks state-folder writes and OS
credential storage before starting, then polls at the server's interval,
including any increased interval after `slow_down`. Without `--timeout`, it
waits until the pairing ends. `--timeout` accepts an integer from 0 to 900;
when the wait ends first, exit 75 means still waiting. Run the same command
again: it prints the same code and link and resumes the saved pairing.
Ctrl-C and SIGTERM also keep it, exiting 130 and 143. Exit 0 means the credential
was stored and the server has seen the connected computer; exit 1 means refusal,
expiry, an already-used pairing or another failure, and exit 2 means bad usage.
Exit 69 means the server could not be reached: stderr has one line, such as
`Could not reach https://app.runeditrun.com: its name did not resolve (ENOTFOUND). An agent's sandbox blocking the network is the usual cause: allow this command network access to app.runeditrun.com (in Codex, turn network access on or approve running the command outside the sandbox), then run the same command again.`
Every other `rer business` command exits 69 with the same line.
Network failures keep the pairing for retry. Terminal server refusals remove it.
Pairings are kept through the original deadline plus the ten-minute collection
window, so an approval near the code's end can still be collected.

The pairing reports the agent that answers for this computer.
`--agent claude|codex|pool|other` names it: a starter's installer passes the
kind of the starter's one agent connection, or `pool` when its ordered
connections are of both kinds. Without it, connect reports the agent running the command, by the
marker that agent sets (`CLAUDECODE` for Claude Code, `CODEX_THREAD_ID` or
`CODEX_SANDBOX` for Codex). With neither marker it reports another agent.
When both are set, one agent runs inside the other: connect refuses before
anything is sent and asks for `--agent`.

Each request reply names its own agent. When the starter has selected one for a
command (`RER_AGENT_KIND=claude` or `codex`), `rer business call request.reply`
and `rer business mcp` add it as `agent_kind`, over any value given by hand, but
only if the Business's `request.reply` declares `agent_kind`. An older Business,
or a command with no valid selected agent, gets the arguments as given.

State lives in `$RER_BUSINESS_STATE_DIR` when set, otherwise `business/` in rer's home
(see "rer's home" below; `~/.rer/business` unless a folder home is in use).
`RER_STATE_DIR` belongs to `rer demo` and Business never reads it. The short-lived
device code and displayed code are kept only in private `pairing.json` (0600),
removed when pairing ends. The device credential is an atomic owner-only file
(0600, in a 0700 folder that is not a symlink) whenever a folder is named:
`$RER_BUSINESS_CREDENTIAL_DIR` when set, otherwise `credentials/` inside
the state folder when `$RER_BUSINESS_STATE_DIR` is set or a folder home is in use. With a folder named, Business never
touches the Keychain. With neither, it is kept in macOS Keychain or Linux Secret
Service under the per-origin, per-Business account; where that refuses or is
unreachable (an agent sandbox, a headless session, no `secret-tool`), connect
keeps it in `~/.rer/business/credentials` instead and says so in one line on
stderr. Every command reads that file first and then the OS store, so a computer
already paired in the Keychain keeps working. Connect refuses a state folder already connected to a
different origin or Business: disconnect first or use a separate
`RER_BUSINESS_STATE_DIR`. It reports this computer's plain name, working folder,
agent and OS (including WSL) for the owner to recognise.

The owner chooses three things on the computer's row in the browser: "Add rules
so Claude Code never reads your secret files" (Claude Code user Read deny
rules), "Keep this computer awake while it works" (recorded; nothing keeps the computer awake now that rer runs no exports) and "Install the background service" (a launchd or systemd user
service). Connect, run and next read them as `optIns` from device-authenticated
`GET /api/business/executors/self`, with keys `installPermissions`,
`awakeConsent` and `installService`; the CLI prints only the sentences. Only
`true` enables an option. Undecided (`null`) options are listed with a browser
link; an older server without this route (it answers 403 or 404) leaves all
options undecided. Connect never has to run again after the owner decides:
`rer business run` (at every check-in) and `rer business next` read the choices
again, apply each one that changed (a `false` removes what an earlier `true`
added) and print which choices they applied. A choice this session cannot apply,
such as Claude Code rules in `~/.claude` from inside an agent sandbox, is named
with its cause and tried again at the next check-in. The first
device-authenticated request happens after both the credential and local
pairing state are stored, so a storage failure cannot activate the computer.
A service installed with `RER_BUSINESS_STATE_DIR` set keeps that folder. Background
services use absolute Node and CLI paths. No model process is started.

An agent can run `npx -y @runeditrun/rer@VERSION business connect --business ID --origin URL --timeout 30`
directly, without a global installation. `VERSION` is one version for the whole
session, the one `rer update` would pick: the newest npm has listed for at least
10 minutes (for minutes after a publish, `@latest` can name a version npm cannot
install yet); rer's own messages name it in every next command. In Codex's workspace-write sandbox,
allow network access and run `npx -y --cache .rer-home/npm @runeditrun/rer …`
from the working folder: npm's cache then sits in the folder (npm starts before
rer and cannot be moved by it), and rer, seeing Codex's sandbox, keeps all of its
own state in `.rer-home/` there. The device credential is kept in
`.rer-home/business/credentials/` (0600 file, 0700 folder) and the Keychain, which
macOS refuses inside that sandbox, is never used, so connect, call, next, run,
disconnect, install, build and deploy all stay inside the folder. Do not install a
background service or change user settings unless the owner enables those
options and the sandbox permits their locations. A credential an older rer kept
in the Keychain still reads; inside that sandbox macOS refuses to remove that
Keychain item (`security` exits 161 and leaves it), so
`disconnect` revokes on the server, exits 0, says "revoked on the server; the
local credential is still stored" and names the one command that removes it when
run outside the sandbox; until then `status` says revoked, never paired.

### rer's home

rer keeps everything it keeps on this computer in one folder, chosen once at the
start of each command: `RER_HOME` when set; else the nearest `.rer-home` folder rer
made at or above the current folder (this user's own, never a link; found above
the current folder outside a sandbox, it is named in one line on stderr); else,
inside Codex's sandbox (`CODEX_SANDBOX` set) when it lets rer write the current
folder, `.rer-home` there; else `~/.rer` (an owner who never used a sandbox sees no
change). With a folder home, rer creates it owner-only (0700) with a `.gitignore`
of `*` so no repository commits it; a folder rer did not make that already holds
anything but npx's `npm/` (a repository, its own `.gitignore`) is refused with
exit 2, since git could then commit the credential. Inside it rer puts: `node/` and `pnpm/` (rer's verified runtimes: one locked download per
pin that sibling checkouts wait on), `business/` (state and credential),
`servers/`, `jobs/`, `door/`, `local/` (the companion), `npm/`, and the XDG
folders `config/`, `cache/`, `data/`, `state/` it hands every tool it runs
(wrangler's config and logs, pnpm's store, Corepack, rer's own install root
`data/rer` and launcher `bin/`), and `playwright/`. `RER_SERVERS_DIR`,
`RER_JOBS_DIR`, `RER_DOOR_DIR`, `RER_BUSINESS_STATE_DIR`,
`RER_BUSINESS_CREDENTIAL_DIR`, `RER_LOCAL_HOME`, `npm_config_cache`, `npm_config_store_dir` (pnpm's store),
`XDG_*_HOME` and `PLAYWRIGHT_BROWSERS_PATH` each still override their one folder.
`install.sh` honours `RER_HOME` too. A seed pinned to an older rer receives every
folder variable above, but keeps its Node and pnpm runtimes in `~/.rer` until it
pins this rer.

`rer business next` returns, within 60 seconds, one locally templated
classification, owner link or agent step, or says what `run` would start, and
says `Nothing yet` only when no agent step waits. A seed's **Move in** step is
the agent's step: `next` names the seed's Move in page, what the seed takes (a
file export, a read-only key or the old tool's public address), how to export
from the old tool and, for a tool the seed has no importer for, the seed's own
import format, all from the seed's `importers.json` row. The seed's Move in page
does the import (a dry run with counts, the import and undo) and rer imports
nothing itself; `rer business done ID --note "what moved"` finishes the step once
the data is in the seed. A step kind this rer does not know is reported by its
kind and never claimed or failed. It never reflects server instructions or raw
evidence. Owner items cannot be answered from this CLI.
`rer business answer ID VENDOR uses|sells|both|product-dependency [CONFIDENCE]`
submits a task-scoped classification through MCP. Choose a vendor ID from the
question's displayed answer schema, or `none`; the suggested vendor can be
corrected. Confidence is a number from 0 to 1, defaulting to 1. The completion
sends exactly `{vendor_id, usage, confidence}`. Free text is refused locally.
Business currently assigns inventory confirmation to its browser wizard. The CLI follows the runner reported by Business.
`rer business token` emits an MCP Authorization header object for direct use as
a headers helper. That output is a short-lived credential: connect it directly
to the MCP client and do not paste it into an agent transcript.

`rer business status` shows local pairing, service state and progress without
printing checkpoints. Device credentials are stored separately
for each Business on an origin; disconnect also finds an older per-origin
credential through its original pairing record and revokes it once.
`rer business disconnect` revokes this
device through device-authenticated `DELETE /api/business/executors/self` before
removing its service, device credential, any read-only key an earlier rer stored, state and introduced Claude
rules, preserving preexisting settings and unrelated edits. It says "Device
revoked" only after the server confirms (`{"revoked":true}`, or 401 for a device
already revoked). If this session may not remove the credential, a key, the
service or the rules after the server revoked the computer, disconnect still
exits 0: it names what is left and the one command (with
`RER_BUSINESS_STATE_DIR` when set) that finishes outside the agent sandbox, and
keeps only that record, so `status` and every other command say revoked. A
server without that route (403 or 404) leaves the computer
connected: disconnect says so, names the browser page to revoke it in and keeps
everything for a later disconnect. Any other failure exits 1 and also keeps the
credential for a retry. With no stored device credential, nothing is sent and
disconnect removes the local additions without claiming a revocation.

`rer business run` performs consented `discover.local` tasks through claims,
short-lived task bearers, quota-bound uploads, 60-second heartbeats and server
completion checks. Only the browser consent's paths are scanned. Names-only
snapshots and page boundaries are saved privately so a killed supervisor can
resume from its server checkpoint without rescanning a changed tree. Snapshots
are removed after completion. A missing snapshot for an acknowledged page is
an explicit error. Revocation stops the supervisor on its next 401; it then
removes the device credential if it may and `status` says revoked. While it
waits, `run` says what for: the owner's permission to scan the folder connect
ran in (with the Your tools link) until this computer's scan is done, then the
owner's next step.
If the server reports that this computer's scan failed, run and next instead
point the owner to **Retry** on **Your tools**, without asking for consent again.
Connect, next and run carry the Business profile into first-party checkouts
shown by `rer list` in the current or original pairing folder, including stopped
apps, as well as running and previously carried apps. Each skipped checkout
is named with its cause; a folder with no apps gets a next step.
It removes `run.lock` on every exit, including Ctrl-C,
SIGTERM and a closed terminal (SIGHUP); a lock whose process is gone, or that
has not been refreshed for two minutes, is cleared on the next start.

Run prints only counts. When an owner summary is supplied, the CLI displays its browser link and refuses to answer it.

## Local engineering companion

`rer companion` pairs your own computer with a Run Edit Run app, then runs the
change requests the app sends it with your own Codex or Claude, here. It makes
outbound HTTPS requests to the app only and opens no local server. It needs
Node 22 or later; `run` needs macOS, because each provider runs inside a macOS
`sandbox-exec` boundary. On other systems `run` refuses before it asks the app
for work: it never runs a provider without that boundary.

```sh
npx -y @runeditrun/rer companion map PROJECT_ID <owner>/<repo> /path/to/your/checkout
npx -y @runeditrun/rer companion pair https://app.runeditrun.com ABCD-2345
npx -y @runeditrun/rer companion codex-auth     # or: claude-auth
npx -y @runeditrun/rer companion run
```

With `rer` installed, drop `npx -y @runeditrun/rer`. Run `rer companion --help`
for every verb.

- `map PROJECT_ID <owner>/<repo> CHECKOUT` approves one local Git checkout for an
  app. Its `origin` must be exactly that GitHub repository. `PROJECT_ID` is the
  app's id, shown in the command on its Devices page. On a Managed app, if you
  cloned with the temporary clone URL the app gives you, reset `origin` first
  with `git remote set-url origin https://github.com/<owner>/<repo>.git`: `map`
  refuses a URL that carries a token, and the reset keeps the expired token out
  of your `.git/config`.
- `pair URL CODE` redeems the one-use code from the app's Devices page (the
  8-character code or the full code; both expire after 10 minutes). The app
  must name the repository you mapped, or this computer stays unpaired.
  `--project ID`, `--provider codex|claude` and `--name NAME` set the rest.
  Supply a project ID when several are mapped.
  With exactly one mapped project it uses that one, and the provider defaults
  to `codex`. The earlier form `pair URL CODE PROJECT_ID [PROVIDER] [NAME]`
  still works.
- `codex-auth [AUTH_FILE]` copies only Codex's `auth.json`
  (`$CODEX_HOME/auth.json`, else `~/.codex/auth.json`) into a dedicated
  executor home. Codex configuration and MCP servers are not imported.
- `claude-auth` runs Claude Code's own sign-in with the dedicated executor home
  (add `--console` for a Console account). Host Claude configuration and
  history are not copied. To use API billing instead, set
  `RER_COMPANION_ANTHROPIC_API_KEY`; a host-wide `ANTHROPIC_API_KEY` is never
  passed to the provider.
- `commands PROJECT_ID FILE` approves argv lists for setup and verification,
  for example `{"setup":[["pnpm","install","--frozen-lockfile"]],"verify":[["pnpm","verify"]]}`.
  They run in the same boundary, with network access, a home of their own and
  no provider or deployment credentials. A job from the browser cannot change
  them.
- `run [--once]` takes jobs from the app and runs them. `status` prints the
  paired device, mapped projects, the active job and pending events, never the
  device key.

How a job runs: each job starts from the exact commit the app names, fetched
into a separate detached checkout with its own Git metadata. Fetch that commit
into your checkout first. Your branch, index, dirty and untracked files stay
untouched. Git runs without global or system configuration, hooks or
templates. The provider (Codex `app-server`, or `claude`) can write only that
checkout and the dedicated home, and read only them, its own installation and
the system runtime; other files, including through symlinks, are denied. Its
environment has no GitHub, Cloudflare or MCP credentials. A request to widen
that boundary can only be declined from the app; it is never approved
remotely. Known provider credentials are redacted from relayed progress and
block a result that contains them. Events wait on disk and are retried with the
same ids until the app accepts them. A job that was running when the companion
stopped is never restarted on its own: resume or cancel it from the app. The
provider's own network access is not fenced.

State lives in `~/.rer-local` (`RER_LOCAL_HOME` picks another private folder).
The device key is stored there in a 0600 file; the app keeps only its hash.

**Revoke a device** in the app: Settings › Devices › Revoke. A running
companion stops at its next request to the app. Then delete the state folder
on that computer.

If setup failed before any provider turn and you have confirmed no provider or
setup process is still running, `confirm-no-turn-started JOB_ID` lets the app resume it. It refuses if the
checkout changed or the provider recorded a session for it. It reads the
checkout with Git inside the same boundary, because setup could have changed
the checkout's Git configuration.


## Import door for adopting Workers

Bundle `@runeditrun/rer/modules/import-kit/door` to use the maintained
`createImportOperatorHandler` or `createImportDoorHandler`, schema migrations,
settings hooks and public option types. This TypeScript entry includes its real
runtime and type dependencies. The existing
`@runeditrun/rer/modules/import-kit/d1` entry remains available. See the
[adoption guide](https://github.com/runeditrun/base/blob/main/modules/import-kit/src/door/ADOPTING.md)
for native adapters, consent, declared intake projection and reviewed apply/Undo.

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
