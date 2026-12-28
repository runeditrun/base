# Run it locally

<!-- BEGIN COLD RUN BUDGET -->
Allow roughly 500 MB–1 GB of downloads and 1–3 GB of disk space for a first run, including Node, rer, the app and its dependencies. The app and your computer can need more; later runs reuse downloads.
<!-- END COLD RUN BUDGET -->

Start a published seed with one line (Node 22 or later; git is required; rer brings pnpm):

```sh
npm view @runeditrun/rer time dist-tags --json | node -e 'const p=JSON.parse(require("fs").readFileSync(0)),t=p.time,l=t[p["dist-tags"].latest];console.log(Object.keys(t).filter(v=>/^\d+\.\d+\.\d+$/.test(v)&&t[v]<=l&&Date.now()-Date.parse(t[v])>=6e5).sort((a,b)=>t[a]<t[b]?-1:1).pop())'
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev <owner/repo>
```

`VERSION` is one rer version for the whole session: the newest npm has listed for at least
10 minutes (for minutes after each publish, `@latest` can name a version npm cannot install yet).
Print it once with the first line above and write that number into every command, as rer's own
messages do.

To start several tools together this way, first let one command finish on its own
(`npx -y --cache .rer-home/npm @runeditrun/rer@VERSION --version`), then start as many as you like.
Several first `npx` starts on one empty npm cache can break npm's own copy of rer before rer runs
(`ENOTEMPTY`, or `rer: not found`), and later starts then fail with it. If that has happened, delete
the `_npx` folder in that cache (`.rer-home/npm/_npx`, or `~/.npm/_npx` without `--cache`), let that one
command finish, and start the tools again. An installed `rer` does not need this.

For example, use `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev just-every/run-inkwell`.
It clones the seed into `./<repo>`, installs its dependencies, sets up a local
owner and starts the app. The clone has every commit and release tag (file
contents arrive as a checkout needs them), so `git checkout <tag>` adopts an
older release. To set up without starting, use
`npx -y --cache .rer-home/npm @runeditrun/rer@VERSION setup <owner/repo>`. To start the seed again later, run
`cd <repo> && npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev`. Without Node 22 or later, use
`curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev <owner/repo>`: it
brings its own Node and installs `rer` in `~/.local/bin`, editing no shell
profile (its last lines say how to put it on PATH; `"$HOME/.local/bin/rer" cli path`
shows the line for your shell). A person who wants a bare `rer` can also run
`npx -y @runeditrun/rer cli install`. The installer's Node stays private to `rer`:
it puts no `node`, `npm` or `npx` on PATH. In the rest of this file `rer VERB`
means `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION VERB` run from the checkout, or a bare `rer VERB`
if you installed it. First-party commands fetch and verify
the exact pnpm version declared in `package.json` when it is missing, using
`$HOME/.rer/pnpm`; no global pnpm installation or sudo is needed. That pnpm stays
off PATH, so where a project's docs say `pnpm run X -- ARGS`, run
`rer run X -- ARGS`: the same script, with the pnpm and Node the project pins.
`rer run` alone lists the scripts.

Downloaded JavaScript tools also run with rer's runtime. Open the
folder containing the file and run `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION run --script ./tool.mjs`
followed by its arguments. For the Oncall PagerDuty exporter, from Downloads:

```sh
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION run --script ./oncall-export.mjs pagerduty
```

This uses the Node running `rer`. It
needs no checkout or pnpm. The path is relative to the current
folder, or to `--cwd DIR` when supplied before `--script`; all remaining
arguments go directly to the file.

First-party seeds pin the command implementation in either vendored mode or
package mode. Vendored mode carries Base's exported CLI; package mode pins an
exact `@runeditrun/rer` devDependency. In both modes the checkout's
`OPERATIONS.json` argv and `package.json` aliases select the version that
`rer VERB` runs.

To bring existing data into a seed, sign in as the owner and use its import
screen. First step: open this path on the destination app:

```text
/app/import
```

Import a supported source export using the authorized session. Choose the preview if the company wants to review the plan before applying it. Reconcile the result against native data;
use Undo from the same history when needed. Base's reference accepts people JSON
here, not installation `.rer` archives. Editions adopt this same door
with their own supported readers and native adapters.

## Launch with one command

From a runnable edition's root, `rer dev` is the whole launch. It installs
locked dependencies when they are missing or older than the lockfile. On a
checkout that is not set up it sets up a local owner
(`owner@<checkout-name>.test`) and fills the setup answers the seed declares a
`localDefault` for in `rer-setup.json`. Then it starts the app and prints the
`RER_READY` lines. It never prompts and never re-runs setup on a checkout that
is set up. A required setup answer with no value and no `localDefault` stops it
with exit 3 and a message naming the field.

- **Port.** The first port from 8787 that is free on both `127.0.0.1` and `::1`
  and held by no registered server. Override with `rer dev --port N`; start the
  search elsewhere with `RER_DEV_PORT_FROM=N`. The search moves past a port in
  use as soon as it cannot bind it, and on a busy computer it allows longer (15
  seconds, up to 60 at a high load per CPU) before it gives up.
- **Detaching.** Without a terminal (an agent's shell tool) `rer dev` returns once
  the app is ready and leaves it running in the background, printing its
  private log path; in a terminal it stays in the foreground and Ctrl-C stops
  it. `--detach` and `--foreground` override that.
- **Progress and resuming.** A first launch can take several minutes. It prints
  a progress line at least every 30 seconds (`progress` events with `--json`).
  If the calling command is killed the launch carries on; run `rer dev` again to
  reattach or to finish an install or setup that stopped. A second `rer dev`
  reprints the ready lines.
- **Server limit.** Up to 10 dev or preview servers run on one computer. Set
  `RER_SERVER_LIMIT=N` to change it. A fleet can instead set `RER_SERVER_LIMIT_FILE=PATH`,
  a file holding the limit, read at every start and overriding `RER_SERVER_LIMIT`
  and the limits other running servers recorded.
- **How long it runs.** A seed with scheduled triggers runs until it is stopped or
  the computer restarts. One without them also stops after 12 hours (43200
  seconds) without activity. `--idle-timeout SECONDS` or `RER_SERVER_IDLE_SECONDS=N`
  sets that time for either.
- **Stopping.** `rer dev --stop` stops the server, and any launch still preparing.
- **The run site.** A seed that declares a run site also prints `RER_SITE URL`
  after the ready lines: its static marketing homepage, `/run` and docs, built
  from edition identity and served on the first free port above the app's. The
  app itself (`RER_READY`) is the installed instance: its `/` is the Lobby, with
  Sign in once setup has claimed the owner. Companies can request a first-run review before setup with `RER_REVIEW_FIRST_RUN=1`.
  `rer build --site` writes the same site to its declared folder and names it;
  `rer deploy --site --dry-run` prints the site Worker, custom domains and www
  redirect it would create, with no provider request.

## Install for a real owner

To install with a real owner mailbox instead, run the verbs yourself from the
runnable edition's root: install locked dependencies, prepare its local owner, then start
development:

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

`rer install` installs the locked dependencies only. The Playwright browser a
seed's tests use downloads the first time a command needs it (`rer verify`, or
`rer run` of a script that runs Playwright), so an owner who only deploys never
fetches it. `rer dev` and `rer preview` open the page once in a hidden browser before
they announce it: the checkout's own when it is there, else the Chrome installed on this
computer, and they download one only without either. `rer setup` ends by listing what a hosted deploy will still need,
read from the deploy declaration: your Cloudflare login on this computer
(`rer cloudflare --login`), or an account ID and API token (with the permissions,
or the project's deploy guide), each required secret not yet
set, and production sign-in's mail inputs.

Commands that run project work select the exact Node version declared by the
project. They use an exact matching installed runtime or a checksum-verified
copy cached at `~/.rer/node/node-vVERSION-PLATFORM-ARCH/`; when needed on
supported platforms, the runner retrieves the official Node release and checks
its SHA-256 against `SHASUMS256.txt`. It does not change global Node installations.
Set `RER_NODE_AUTO=0` to disable automatic selection. If selection is disabled
or acquisition fails, the command reports the required runtime and repair
action. Resolve that runtime requirement, then repeat the same `rer` verb.
A cached copy of your own that is cut off or changed is replaced by a fresh verified
one in the same command. One that is a link, another user's or open to other writers is
refused; the message names what is wrong and the step that cures it.
Help, check, describe, doctor and stop do not select or acquire Node.
A runtime that has just verified also drops its stale `.quarantine-` copies and
Node's unused `include/` headers, which saves about 250 MB per Node release;
`rer doctor` lists what it could not remove. `rer doctor` also warns, without failing,
about Node releases, workerd versions and pnpm pins that checkouts running on
this computer set differently (each distinct pin keeps its own copy), and about
a checkout on another volume than your home folder, where pnpm cannot clone
packages from its store.

After `RER_READY`, a seed with dev identity prints `RER_SIGNED_IN EMAIL`
and `RER_OPEN URL`: open that URL on this computer and the app opens signed in
as the owner. Treat `RER_OPEN` as a
credential; do not share it.
Base records first-run completion on claim. If the edition has a setup page of its own, complete it using the company's records before handover.

Invite another person from the app's operator access screen, then choose
**Sign in as <name>** beside that person. The same action appears at `/signin`;
it accepts their current invitation and opens `/app` with their assigned role.
In a fresh browser profile, open the link printed by plain `rer dev` to receive
this checkout's key cookie and switch people without email.
`rer dev --as person@example.com` also selects an invited or active person, including one invited at a built-in persona's address (the persona name selects them too);
for an email that is no one in the local database, it lists the people it takes.
An explicit `--as` link works in a fresh browser and opens only the selected account.
Local dev and demos send no mail and have no mail-reading step. Setup, the ready
lines, the first screen, the sign-in form and the answer to an invitation say so.
Cancelled or expired invitations and inactive people cannot use these actions.

The saved local port is used; a first setup saves the first free port from 8787. Explicit ports are decimal
integers from 1 through 65535 and must be free; a busy requested port fails
instead of silently moving. Only `127.0.0.1`, `localhost` and `::1` are allowed.
Dev applies the selected host and port to both the listener and runtime bindings;
readiness is bounded and failure stops the owned processes. Sign-in and dev-key
cookies are named for the port, so checkouts open side by side on different
ports in one browser each keep their own sign-in.

A first `rer setup` without `--port` saves the first free port from 8787 and prints
it in one line; it never saves a port another process listens on, on any
address. When the saved port is in use, `rer setup` without `--port` takes a free one the
same way, saves it and says which: a copy restored beside its running original starts
with the ordinary commands. To move a checkout whose saved port is held by another checkout (or
by nothing), run `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev --port N` in it: only the saved port
changes, its owner and data are kept, no reset is needed, and the app starts
there. A refusal for a busy port names the process or checkout that holds it
and gives that exact command with a free port. A first start whose port another
process took during setup moves to a free port by itself.

Heavy work (install, setup, build, verify, and the setup, migrations and
build that `rer dev` and `rer preview` run before they serve) waits in a
machine-wide gate in `~/.rer/jobs` while every job slot is in use or available
memory is at or below 2 GiB. The number of slots depends on the computer's
memory: one per 3 GiB (what one setup, build or deploy holds at its peak), at
least 1, unless `slots` in `~/.rer/jobs/config.json` (or `RER_JOBS_SLOTS`)
sets it. CPUs set no limit: a deploy is mostly network. A 16 GiB computer runs
five tools' setups or deploys at once; a small container often has one, so a
first `rer dev` can wait behind another checkout's `rer verify`. Available memory is what the OS can
reclaim (macOS: free, inactive, speculative and purgeable pages from
`vm_stat`; Linux: `MemAvailable`), not the small "free" counter. A waiting
command says so in one line naming the job it waits behind (its seed and verb),
that job's checkout and how long it has run; the full message adds the queue
position and the available memory against the floor. Change the floor with
`RER_JOBS_MIN_FREE_MEMORY_BYTES` (bytes; 0 turns it off). A running dev or
preview server never waits in the gate, and a new one starts unless available
memory is below its own floor, described below.

Before installing, check `seed.json` → `regionalSetup` for supported address
countries, workspace currencies, tax profiles and limits. Use the company records for its country,
address region, currency and tax profile. `rer describe --json`
also shows the declaration. Follow its `path` when the app collects these
choices itself.

Missing non-interactive setup answers exit 3 and name the manifest fields.
Read `rer-setup.json` and pass a private, mode-0600 JSON object keyed by those
names using `rer setup --answers PATH --non-interactive`,
for example `{"OWNER_EMAIL":"owner@example.com"}`. Secret values stay in
private inputs and never go in command arguments. A setup rerun with the saved
owner and origin preserves existing owner/data and exact private settings.
Conflicting saved identity or origin reports an actionable recovery path.
Review reset's exact removal inventory before confirmation. If data must be
kept, back up this installation first; restore that archive
only into an empty destination. Rows
the app's own migrations insert, such as default settings, do not count: the
archive's rows replace them. Any other row refuses the import, naming its table.

Queue waits report immediately with a reason and numeric one-based position,
then refresh about every 15 seconds while waiting. The running command reports
its live queue position. Package mode has no queue status verb; vendored mode
can inspect the live queue from the runnable project root with
`node scripts/base-cli/modules/job-queue/cli.mjs status`.

Supply the company's owner mailbox in the private setup answers or use `--owner-email`. Setup builds the app, applies local
migrations, prepares the first owner, requests an ordinary sign-in message and
stops its temporary app before it exits. Existing owner data and private
settings are preserved on a repeated setup.

Dev starts the real local app with assets and HMR and prints `RER_READY URL`
after the application health check. With dev identity it then prints
`RER_SIGNED_IN EMAIL` and `RER_OPEN URL`. The `RER_OPEN` URL carries this
checkout's dev key in its fragment: opening it signs the browser in through a
real dev session, and the key is removed from the address bar and kept only as a
host-only cookie. Treat that line as a credential and open it only on this
computer. The app name and browser title identify Dev mode.
`rer dev --as PERSONA` issues a link for that persona on this checkout. Open it
within 15 minutes to start a normal dev session for that account. (A seed
whose dev layer predates such links gets the checkout-key link with `as=`, and
`rer dev` says so: it can sign in as anyone, so keep it on this computer.) Use
`--as signed-out` to open without a session. To sign in as an invited member,
run `rer dev --as THEIR_EMAIL` on the running checkout; no second server starts.
Only plain `rer dev` saves the checkout-wide owner link in `.rer/local/open-url`.
Captured email and its browser UI have been retired.

Dev and preview are managed servers. In a terminal the first invocation stays
active while serving; without one, `rer dev` returns once the app is ready and
leaves it running (see the launch section above). Use `rer dev --stop` or
`rer preview --stop` to stop them; `--idle-timeout SECONDS`
sets inactivity cleanup. Compatible repeated starts reuse the registered
server, print readiness and exit. Preview serves fixed production output; dev
serves live source edits.
Both retain the same owner and `.wrangler/state`.

Both also run the project's Cron Triggers on their schedule, read from the same
files `rer check` reads for the deployed Worker (`wrangler.jsonc`, `wrangler.toml`,
a deploy template such as `deploy/wrangler.template.toml`). Each run prints one
`RER_SCHEDULED TIME "CRON" ok MSms` line. If two of those files declare different
schedules the server refuses to start and names both files; make them the same.

A server whose project declares Cron Triggers runs until someone stops it, its
terminal closes or the computer restarts: its scheduled work is the use, even
when nobody visits. A server without them also stops after 12 hours (43200
seconds) without activity. Start either with `--idle-timeout SECONDS` (or set
`RER_SERVER_IDLE_SECONDS`) to choose that time; scheduled runs do not extend a
time you chose. Setup and the ready lines say which of these applies.

Nothing starts a local copy again by itself, and its scheduled work runs only
while it does. When a copy ended without being asked to, the next `rer` command
for its folder says since when and why, `rer list` names it, and a page left open
on it says that it has stopped. `rer dev` goes on with the same data. Work that
must run every day belongs on a hosted copy: `rer deploy`.

Up to 10 dev or preview servers run on one computer, so several seeds can run
side by side. At the limit a start is refused and the message lists the running
servers with the command that stops each; start with `RER_SERVER_LIMIT=N` to
allow more. Machine load alone never refuses a start or holds heavy work; a
fleet that wants a load guard sets `RER_SERVERS_LOAD_THRESHOLD=N` and
`RER_JOBS_LOAD_THRESHOLD=N` (the 1-minute load) in its own environment.
When `rer dev` or `rer setup` holds a step 20 minutes for that guard, it stops with `Not started: this computer is busy`, the measured load, the threshold and the next step (run the same command again, or raise `RER_JOBS_LOAD_THRESHOLD`); it is never reported as a failed migration.
A start measures installed `node_modules` and `.wrangler` (including local D1
state) and requires twice those bytes plus 256 MiB, with a 1 GiB minimum. It
checks the checkout, the selected temporary directory (`TMPDIR`, then
`TMP`/`TEMP`, then the OS default), and the actual server registry directory
(`RER_SERVERS_DIR` or `~/.rer/servers`). A refusal names the path and exact free
and required bytes. `RER_SERVERS_DISK_FLOOR_GIB=N` explicitly replaces the
estimate (GiB, decimals allowed, 0 disables the floor).

A new server is refused only when available memory is below 1.5 GiB. An idle
dev server holds about 0.5-1.3 GiB and a preview about 0.4-0.8 GiB. The message
gives the available memory, the floor and the running servers with their stop
commands; start with `RER_SERVERS_MIN_MEMORY_BYTES=N` (bytes; 0 turns it off) to
start anyway. Reusing a checkout's running server is never refused for memory.

## Back up and restore this installation

Use `/app/import` above for owner move-in. The low-level `rer export` and
`rer import` commands below back up and restore this installation. They do not
use the shared door's reviewed plan, reconciliation or Undo, and their `.rer` archive cannot be uploaded to that screen.

Reset is destructive local cleanup; preserve a backup of any data you need to
keep before resetting. Archive export saves under
`exports/`: normalized relative paths such as `exports/x.rer` and
`./exports/x.rer`, and absolute paths inside this checkout's `exports/`, are
accepted. An absolute path outside the checkout is also accepted. Export
refuses other paths in the checkout, `..` segments, unsafe symlinks and any
path served by the app. Archive restore requires an empty destination.

**Keep the original stopped and intact.** Stop the app with `rer dev --stop`
and keep writers, schedules, mail and deliveries off. Make a fresh backup with
`rer export --output exports/x.rer`. Verify the source, date and digest. Use the
latest intact backup after all erasures, restrictions and corrections, by itself.
Keep the original and its audit history.

In a separate, empty installation, place that private file in `exports/` and run
`rer import --input exports/x.rer`. Wait for the command to finish. Keep the copy
isolated for human review. Check the rows, absences, access, pending work, holds
and audit history against the original. If they disagree, stop.

Before any startup, even a health check, verify that the tool's running code
uses the updated first-run module. An installed launcher alone cannot update a
tool's bundled code. Retain the completed import record until the first private
start records the restore. The updated module skips company setup, even for an
empty restore. A previous start may already have changed data. Reconcile any
such change separately. Check the data and holds again after a private restart.

After restore or upgrade to installation-local mail authority, the owner requests
a fresh sign-in email on the hosted app and confirms the link once. This
re-enables owner mail for both managed relay and Cloudflare.

Sign-in never travels with an archive. A product whose archive carries its
operators restores each team member except one owner as **needs a new invite**
on the members page: they cannot sign in, Reactivate refuses, and **Re-invite**
sends the normal invitation; accepting it signs them in with the same role and
records. When the archive carries no operators, `rer import` says so: invite
each team member again from the members page.

Other supported operations are `rer verify`, `rer deploy` and `rer describe`.

Use `rer dev --stop` or `rer preview --stop` (or Ctrl-C) before `rer build`,
`rer verify`, `rer reset` and data transfer. Reset removes only the
declared local inventory: local database/storage state, owner and sessions,
CLI and installer bookkeeping, and generated private settings. It
keeps source, dependencies, exports and deployment receipts. It refuses active
operations and ambiguous or linked state.

When the local database, or a table in it, is gone, `rer setup` and `rer dev` stop
and say what is missing, and `rer doctor` names it without changing anything. Keep
what is left, including local configuration, and recover separately as above.

Local export creates a private archive with an integrity receipt and explicit
exclusions. Export, reset and import print only their own steps: Node's
"SQLite is an experimental feature" notice and wrangler's local-only hints
(such as "Use --remote if you want to access the remote instance") are left out.
They are local operations; nothing remote is read or changed. Archive restore validates the archive and restores into an empty destination.
A large install takes many minutes (about 30 for 1.2 GB on a busy machine), so export and import
print a line every few seconds: the first says roughly how long an archive of that size takes, then
parts done and bytes, and the time left once two samples exist. An export builds every part before it
writes any, because the archive opens with a manifest that holds the final part count. If an import
stops part-way (the machine slept, or the process was killed), run the same command again: it removes
the unfinished import's staged data, says so, and starts over. An unexpected failure names its error
class and code, never row data, and says to run the same command again.
After verification, a fresh installation may need `rer setup` to establish the
owner and private configuration the archive excludes. Keep the destination
isolated and check the restored content again before opening it.

The same archives move a hosted tool. `rer export --target remote --output FILE`
writes the hosted tool's own data, and `rer import --target remote --input FILE --yes`
restores an archive into a hosted tool that is still empty; either archive also
loads into the local copy. Both act as the tool's owner. From the checkout that
deployed it, the Cloudflare credentials of that deployment sign in for the length
of the command. `--environment NAME` names the deployment; without it rer uses
production when the checkout holds that deploy record, else the only one it holds,
and with several others it lists their names. Without the credentials, give
`--origin URL` and `--session-file FILE`, a private file (0600) with the owner's
session cookie (`name=value`). Keep it outside the checkout and give its absolute
path. A hosted tool deployed before this road existed answers that it has no
backup service yet. The local `--journal` option can carry a stop without the
later messages, corrections or audit entries. Do not use a combined copy for
operations. Preserve the original evidence and recover from the latest verified
backup alone for isolated human review.

Import defaults to the local copy. If you supply `--origin URL`, a local import
accepts only HTTP on exactly `localhost`, `127.0.0.1` or `[::1]` at this
checkout's configured local dev port. That is the saved port, or 8787 when no
origin has been saved. Every HTTPS URL, other host (including a front-door
`NAME.localhost`) or different port requires `--target remote`; without it,
import refuses before reading the archive or preparing data. Leaving out
`--origin`, or supplying a matching local origin, keeps the usual local restore
behavior. `--target remote` still refuses when the adapter does not support
complete remote import.

## Deployment and command inspection

Real deployment uses the owner-account procedure and its private credentials.
After building, use `rer smoke --local recorder --company-name NAME` to check
the emitted Worker, its declared core job and one matching mail receipt on a
disposable local D1. Use `--local none` to check explicit mail-off and zero
deliveries. Both modes generate fixture settings and isolate outbound requests.

Run `rer smoke` from the checkout that deployed the tool to check the deployed
version and its entry pages. When the Worker supports owner mail proof, smoke
authorizes one message through the tool's sender to the verified company owner.
It reports the Worker name, its deployed version and the message ID returned by
the mail service. A walk with an HTTPS loopback Business mail relay records the
message in its test inbox. A Worker that sends no mail (mail off, or a demo) is
NOT RUN, and smoke then ends "did not run owner mail", never "Smoke passed". So
is a Worker whose owner has not yet signed in with a verified email: that is
expected until the owner's first verified sign-in (or the first after the owner
address changes), not a fault, and nothing is sent. A Worker with no mail proof or a sender the proof cannot verify fails the
mail check, named by Worker and version, and nothing is sent.

`rer deploy --dry-run` validates and builds locally, then reads the target
secret bindings using `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. It uses
the same required-secret resolver as deploy: every missing binding and its input
name is reported with the same nonzero exit and error, including in `--json` mode.
Secrets held by the target are inherited; optional absent secrets stay unbound.
Missing credentials or a refused secret-list read fail the dry run. It performs
no provider writes, uploads, secret changes or resource creation. The default environment is `production`; select another with
`--environment NAME`. The dry run does not establish upload acceptance,
hosted health or mail delivery.

`rer describe` reads the current checkout's actual verbs,
flags, aliases, pins, effects and local state without installing or running
project commands. New verbs accept `--help`, `--cwd PATH`, `--non-interactive`
and `--json`. Setup also accepts `--owner-name`, `--port`, `--host`, a
private JSON `--answers FILE` and `--door`. Dev and preview accept `--port`,
`--host`, `--idle-timeout`, and `--stop`; dev also `--door` and `--direct`. Deploy accepts `--environment` and `--dry-run`;
export/import accept their target, file and restore options. `rer check` accepts
`--profile first-party`. Heavy commands accept `--no-queue` only when the
original caller has `CI=true`. Release retains its own compatibility flags.

Local durable state is `.wrangler/state`; CLI bookkeeping is `.rer/local`,
installer state is `.seed/installer`, and the default private settings file is
`.dev.vars` with mode 0600. If a checkout that already has a local database lacks
its session secret there, `rer setup` and `rer dev` make a new one and say so:
everyone signs in again and links sent earlier stop working. Setup writes this checkout's dev key to
`.rer/local/dev-key.env` (mode 0600); a repeat setup keeps it and reset removes
it, which also ends every browser's earlier dev cookie. The key's cookie
allows browsing and switching between personas. An explicit `--as` link
authorizes just its selected session. The dev gate returns 404 when a request
lacks the credential for that operation, including through a tunnel or local proxy.
Any local user or process that can read the checkout can read the key and sign
in as the owner. `rer deploy` refuses the key, and `rer build` refuses output
that contains the dev layer.

The first-party command profile is optional for independently authored
projects. They may keep their own runtime, tools, installer, commands and
provider choices. RER executes only their declared operations and does not
impose Base pins, aliases or state layout.

## The front door (opt-in)

With the installed `rer` command, one process on one port can serve every
checkout on this computer at its own name, starting each on its first visit
and stopping it when idle:

```sh
rer door enable            # port 8700, 10 servers, 12 hours idle
rer door add ~/review/*    # register checkouts; prints each URL
```

`rer door enable --port N --server-limit N --idle-timeout S` changes the
policy. The door stores it with the `RER_*` variables in effect when you
enable it, and every checkout it starts runs with exactly those, whoever
starts the door later.

Each checkout is then at `http://NAME.localhost:8700`, where NAME is its
folder name (a second `cradle` becomes `cradle-2`); `http://localhost:8700`
lists them with their state. Opening a stopped checkout's URL in a browser
starts it (a page reloads once it is ready); images, scripts, API calls and
WebSockets never start one. A checkout the door started stops after the idle
time (its scheduled work then waits for the next visit; start it with `rer dev`
to keep that running), and at the server limit the door stops its own least recently used one,
never a server you started with `rer dev`; when it cannot make room, the page
names what holds the limit. Each name is its own site, so sign-in cookies stay
apart. A name stays with its checkout: `rer door remove NAME` stops serving
it there but keeps the name reserved, and that checkout's next `rer dev` (or
`rer door add`) registers it again. A checkout you move or rename keeps its
name, address and sign-in: run `rer dev` (or `rer door add`) in its new folder.
A copy of a checkout gets a name of its own.

`rer door status` shows the door and every checkout; `--json` gives the same
as data and `--links` adds sign-in links that start a checkout and sign that
browser in. While the door is enabled, `rer dev` sets a fresh checkout up at
its door URL. An existing checkout moves with `rer dev --door`, which keeps its
data and changes only its saved address; `rer dev --direct` moves it back, and
`rer dev --port N` always serves directly at `http://127.0.0.1:N`. A checkout
whose pinned Base predates the door stays direct: the door lists it and a visit
to its door URL starts it and sends the browser to its own address.

Stay direct for a checkout that signs in through an external identity
provider (Google, Microsoft and others reject `*.localhost` callback
addresses). `rer door restart` drains and restarts the door: checkouts that
were starting finish starting, and open tabs reconnect. After a reboot or logout the door needs `rer door start` (or any
`rer dev` in a checkout that uses it); `rer door stop` and `rer door disable`
stop it and opt this computer out.

## If hosted deployment stops

Deploy and removal errors name the failing Cloudflare method and path (without
credentials or query values), its error code and message when supplied, and the
command that continues with the same environment. Keep `.rer/deploy/` private:
it records ownership so a repeat reuses resources safely, and
`.rer/deploy/<environment>.secrets.env` keeps the secrets rer generated for that
environment (session and link secrets) and its Business pairing, so a redeploy
keeps sessions, emailed links and the pairing. To deploy the environment from
another checkout, copy that file there. Without it, `rer deploy` refuses to
replace secrets the live Worker holds; `rer deploy --rotate-secret NAME`
replaces one on purpose. Removing the environment keeps the file as
`.rer/deploy/<environment>.removed-<time>.secrets.env`, because a saved copy of
its data needs those secrets to open its stored connections: to bring one back,
copy it to `.rer/deploy/<environment>.secrets.env` before you deploy again.

`provider-incomplete-pagination` means Cloudflare advertised another list page
but rer could not read a valid continuation, or returned a full page with no
pagination information. A short list without `result_info`, a missing or empty
terminal cursor, and a reached `total_pages` are complete. No resource is assumed
absent from an incomplete list. Check the named call in Cloudflare, resolve the
provider error or incomplete response, then rerun the printed command with the
same account and environment. Do not delete the deployment record.

`owner-claim-failed` means the hosted owner bootstrap did not confirm a claim.
The app may already be deployed while sign-in remains unavailable. The error
names the observed bootstrap POST, HTTP status and application error code when
available; a seed hook that fails before an exchange can only report its hook
cause. Correct that cause (for example, owner authorization or a supplied setup
token that differs from the deployed token), then rerun the same deploy. Leave
a stale supplied setup token unset so rer can issue a fresh token. A completed
claim retires the one-time token; deploying again keeps an existing owner.

`rer deploy --environment NAME --remove` deletes the hosted install's
Worker and its databases and files. Add `--dry-run` to see them first: it lists
the Worker, its address, each database with its size, each bucket with how many
files it holds and the queues, and deletes nothing. It reads the deployment
record, and Cloudflare when this computer is signed in (`rer cloudflare --login`)
or `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` are set; without them it
says that Cloudflare was not asked.

Before it deletes anything, `--remove` saves a copy of each database that holds
rows as `exports/DATABASE-TIME.sql`, readable only by your user account and
ignored by Git. It uses Wrangler's own export, loads the file into an empty
database in memory, compares the rows of every table with the live database, and
prints where the copy is and the command that loads it into a fresh local store.
The live database does not answer the app while Cloudflare exports it, and rows
the app writes after the copy are not in it. Values the app sealed with its
`INSTALLATION_KEY` stay sealed in it; removal keeps that key, with the other
secrets of the environment, in `.rer/deploy/NAME.removed-<time>.secrets.env`.

It stops (exit 4) and deletes nothing when something would be lost that no copy
holds: a database that could not be copied, or a bucket with files in it. It then
names each one and the command that saves it. `--yes` deletes them all the same;
it still copies every database it can. Values in KV, messages in queues and the
data of Durable Objects are in no copy either; removal names KV and Durable
Objects and goes on.

The copy reads back into a local store. For an archive that moves into another
hosted installation use `rer export --target remote --environment NAME`: a plain
`rer export` saves only the local copy on this computer. In a seed without that road, export refuses
`--origin` and `--target remote` (exit 2), saving nothing, and names the command
that exports each hosted database, with the Cloudflare credentials that deployed it:
`npx wrangler d1 export DATABASE --remote --output exports/DATABASE.sql`,
after `mkdir -p exports && chmod 700 exports`, which keeps the file from other
users of this computer. While Cloudflare copies a database, the tool answers no visits. Cloudflare does not export a
database that has full-text search tables. Files the hosted install keeps in R2 are not in that export.

Removal detaches the environment's queue
consumers before deleting its queues, then confirms their absence in Cloudflare.
It waits up to a minute for a deleted queue to disappear from the account list.
If the provider still lists it, the error names the queue and the call; keep the
record and rerun the printed removal command after resolving the cause.
