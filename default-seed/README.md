# Default seed reference

To move people between installations, open the signed-in owner's import door first:

```text
/app/import
```

Choose **Export people** on the source, then upload that unchanged JSON file in
**Move your people in** on the destination. Choose **Import people** to apply and reconcile the plan, or **Upload and review** to inspect it first. Set `RER_REVIEW_IMPORTS=1` to require the review step in the owner screen. The history offers Undo. A paired Business can use signed action-bound grants by default. The company can disable Business imports and revoke signing keys in this screen. See [IMPORTING.md](IMPORTING.md) for the complete local journey.

`pnpm typecheck` (also run by `pnpm run verify`) uses incremental build mode
with checkout-local, gitignored `.cache/typecheck.tsbuildinfo`; deleting it
forces a full check, while `pnpm run build` builds the real Worker and assets.

## Run it locally

With Node 22 or later, run `rer` through npx from this seed's root; nothing is
installed and PATH is untouched. `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev` alone launches it:
it installs dependencies, sets up a local owner on a free port, starts the app and
prints `RER_READY` and a sign-in link. Without Node, the installer script
(`curl -fsSL https://runeditrun.com/install.sh | sh`) brings its own. A person who
wants a bare `rer` can run `npx -y @runeditrun/rer cli install`; below,
`rer VERB` is `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION VERB` otherwise.
`VERSION` is one rer version for the whole session: the newest npm has listed for at least
10 minutes, which the first command in `RUN-LOCALLY.md` prints (`@latest` can name a version npm
cannot install yet for minutes after each publish).
To install for a real owner, run the verbs yourself:

```sh
rer install
rer setup
rer dev
```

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
`dev --as PERSONA` starts as a persona or signed out. Development and demo silently suppress application mail.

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
Review reset's exact removal inventory before confirmation. Back up this
installation first if needed; restoring an installation requires an empty destination.

Queue waits report immediately with a reason and numeric one-based position,
then refresh about every 15 seconds while waiting. From the runnable project
root, inspect the live queue with
`node scripts/base-cli/modules/job-queue/cli.mjs status`.

## Run it on your computer

Use Node **22.20.0** and pnpm **10.12.4**. From this seed's root, the package
aliases below run the same verbs as `rer` with this seed's pinned copy:

```sh
pnpm run deps
pnpm run setup -- --owner-email you@example.com --port 8787 --non-interactive
pnpm run dev -- --port 8787
```

Setup builds the real app, applies local migrations, prepares the first owner,
and stops its temporary Worker. Dev serves Vite assets and HMR using the same
database and auth. Wait for `RER_READY`, then open `RER_OPEN` to enter signed in
as the owner. Its fragment holds the checkout key; treat the link as a credential.

To rebuild and restart, stop the managed foreground server before build or
verification with `pnpm run dev -- --stop` (or Ctrl-C), or stop preview with
`pnpm run preview -- --stop`:

```sh
pnpm run build
pnpm run dev -- --port 8787
```

To run setup again with the saved owner:

```sh
pnpm run setup -- --non-interactive
```

`--help` has no project effects; `--json` emits events and one result for bounded commands. The complete
`rer` command list and flags are in [RUN-LOCALLY.md](RUN-LOCALLY.md).
Managed foreground dev and preview support explicit `--stop` and
`--idle-timeout`; their first invocation stays active while serving, and a
compatible repeated invocation reuses the live server and exits. Stop a server
with `pnpm run dev -- --stop` or `pnpm run preview -- --stop` before running
build, verify, reset or data transfer.

The private `.dev.vars` file is mode 0600; reruns preserve its exact bytes.
Conflicting owner or origin answers fail before effects. Builds exclude and
restore private settings, including interrupted-build recovery. Canonical local
data is `.wrangler/state`; symlinked or ambiguous legacy state is refused. Reset
shows its exact inventory and requires `pnpm run reset -- --yes`; it removes
declared local data, owner, bookkeeping and generated settings while
preserving source, dependencies, archives and deployment receipts. It refuses
active local operations.

Developer-only installation backup and restore use the shared portability
module for supported D1 domain data, with explicit auth, credential and transient-state exclusions. Reset
preserves archives; restoration requires an empty destination and explicit
confirmation. Each first-party seed verifies export/import/export equivalence
across all supported resources. `--target remote` moves the same archive out of
or into the hosted tool. Setup reads the single root `rer-setup.json` through the shared
manifest reader.

See [RUN-LOCALLY.md](RUN-LOCALLY.md), [OPERATIONS.md](OPERATIONS.md) and
[SEED-COMMAND-CONTRACT.md](SEED-COMMAND-CONTRACT.md) for current flags, exit
codes, deployment requirements and compatibility behavior.

## Reference runtime

This is a technical reference, not a finished product edition.

Local mode is for one user’s machine: a process with access to its private
settings and checkout key can sign in as the owner. It runs one Cloudflare Worker: Hono owns `/health`,
`/api`, and `/api/*`; shared operator-auth handlers own `/auth/*`; TanStack Start
owns documents and `/_serverFn/*`. Queue and scheduled exports remain on the
same entrypoint. `/` is the Lobby, the installed instance's homepage (Sign in,
or Finish setup until first-run setup is confirmed), rendered by the Worker from
`GET /setup/state`'s claim reading and `src/core/app/identity.ts`; its run site
(`src/site/`, `deploy-site.json`) is built by `rer build --site` and served by
`rer dev` as `RER_SITE`. The public record at `/records` is request-time D1 SSR, `/reference` is an
invariant prerender, and `/app` plus both private generated server functions
validate the shared D1 session independently.

## First owner and production configuration

The RER `setup` command creates the real first owner through operator-auth and
preserves an existing owner and data on reruns. Local dev opens signed in
through a real, key-gated dev session for that owner (`src/server.dev.ts` is the
local-only entry; `rer build` refuses output containing the dev layer). The
one-click development entry is exercised through the browser in
`tests/local-journey`; no external mail credential or static session is used. Setup and dev do not rotate secrets. Production
deployment uses the owner-account procedure described in
[RUN-LOCALLY.md](RUN-LOCALLY.md). rer supplies the owner's secrets itself, so do
not put them in `.env.deploy` or any `--env-file`: `OWNER_EMAIL` comes from your
setup answers, `SESSION_SECRET` and `INSTALLATION_KEY` are generated once and kept
in `.rer/deploy/<environment>.secrets.env`, and the one-time `SETUP_TOKEN` is
generated for the deploy and retired after the owner claims the app. `AUTH_ORIGIN`
is the Worker's own address, or `PUBLIC_ORIGIN` when you set one. `rer deploy
--dry-run` lists what you still give: Cloudflare access and mail settings.
Do not commit credentials or place them in browser configuration.

## Sign-in, mail and administration

For production, set `MAIL_PROVIDER` to `resend`, `sendgrid` or `cloudflare` and
set `MAIL_FROM` to a sender verified at that provider, as a bare address
(`billing@example.com`) or with a display name (`Your Business <billing@example.com>`).
Resend and SendGrid require `MAIL_API_KEY`. Cloudflare uses the keyless `EMAIL`
Worker binding when configured. Cloudflare's REST API uses `MAIL_API_KEY` and
`MAIL_ACCOUNT_ID`. Sends use the `modules/mail/index.mjs` facade in production mode. The explicit `development`
provider silently suppresses mail in development and demo. Production never
selects it after a remote-provider failure.

For a tool on a Business, `rer deploy` from a computer connected to it
(`rer business connect`) asks the Business for the relay sender itself on the
first deploy when no mail setting is supplied, and writes the key only to the
Worker's `MAIL_API_KEY` secret. Or supply the settings from `mail.sender` in the
deploy environment or owned `--env-file`: `MAIL_PROVIDER=rer`, the assigned
`MAIL_FROM` and `MAIL_RELAY_URL`, and the private `MAIL_API_KEY`. Set
`OWNER_EMAIL` to the verified Business owner. Only that mailbox can receive
mail through this sender.
On this sender only the owner receives sign-in links, so the owner signs in
with `OWNER_EMAIL` (any other address is answered like an unknown one, with no
signal), and teammate mail (invitations, "You were added", teammate step-up) is
off, not offered, and refused by the API with `teammate_mail_off`.
Missing or failing mail denies link issuance; bootstrap and existing-session
access remain independent of mail. Provider API acceptance does not establish
inbox delivery.

The sign-in screen requests a link with `/auth/magic-link`. GET and HEAD
`/auth/confirm?token=…` only preview; explicit POST confirmation consumes once
and redirects to the stored safe `returnTo`. The operator app includes
invitations, role/status management and session revocation. Every action is
authorized by the shared server policy. A native session ends after seven unused days, or
30 days after the sign-in however much it is used. Links last 15 minutes. Role/status changes
invalidate existing sessions and links; reactivation does not resurrect them.
`/auth/signout` revokes the current session. Public errors contain fixed codes
and no credentials.

If mail is not working yet on a hosted install, or `OWNER_EMAIL` was mistyped,
run `rer signin --environment NAME` from the checkout that deployed it, with the
same Cloudflare credentials. It prints a one-time owner sign-in link that works
once, only for the owner, and expires within 15 minutes. Its use is recorded in
the owner's audit log. Signed in that way, correct the address under "Your
sign-in email" in Operator access.
An agent proving a deploy uses `rer signin --as operator --environment NAME`
instead: a one-time link for a member account rer keeps for agents
(operator@rer.invalid, shown in the team list), never the owner, so it opens
the app past the owner's first run, leaves /setup untouched and sends no mail.
That session ends like a person's. An agent's regular work goes through `/mcp`
with its own grant from `rer agent-grant issue` (30 days by default, at most
90), which needs nobody's sign-in and which its key can issue again.
The owner's own agent, such as Claude Code or Codex, needs no Business account
and works against a local run too: open `/agents/keys`, or "Let your own agent
in" in Operator access, make a key and follow the instructions for your agent.
For Claude Code, run the block in Bash or zsh, then paste the key only at the
hidden prompt. Claude Code saves it in your user settings for later sessions.
Once the tool is connected to a Business, open it from there to make one.
`--as EMAIL` takes an existing active member. A failure names the Cloudflare
call, HTTP status and error, or the local error when no Cloudflare answer came.

Optional `AUTH_ALLOW_LIST` is a comma-separated additional email restriction,
including the owner when enabled. `AUTH_IP_LIMIT` and `AUTH_EMAIL_LIMIT`
override the shared durable fixed-window defaults (30/IP and 5/email per
15 minutes). `/api/work` and every unknown descendant authenticate before route
matching; `/api/public/feed` remains public. `/auth/*` exposes the documented
[shared HTTP contract](../modules/operator-auth/README.md).

For local review only, set `AUTH_REVIEW_ENABLED=true` and optionally
`AUTH_REVIEW_EMAIL` (defaults to the configured owner). POST
`/auth/review-session` issues a one-hour review session for an already-active
operator. Issuance and admission reject a non-loopback Host even with forwarded
headers. Disable this flag outside a loopback listener.

## Sign-in page and an optional Auth provider

`/signin` is Base's shared server-rendered sign-in page
([`createSignInHandler`](../modules/operator-auth/README.md#the-sign-in-page)),
answered by the Worker before the route renderer, so it works before
hydration. It offers the email link, the first-owner setup form while the owner
is unclaimed, and "Continue with Auth" when
the app is linked to an Auth install.

To link one, set the optional `IDENTITY_PROVIDER` setup answer to the install's
exact HTTPS issuer and supply a private one-use approval file through
`RER_LINK_TOKEN_FILE` (or the `RER_LINK_TOKEN_FILES` interface-to-file map for multiple dependencies). Setup claims the native owner first, then the provider
pulls the app's public dependency document. The application generates and retains
its own private link key; the completed link supplies the client ID and pinned
metadata. No private key belongs in setup answers. Blank provider input keeps
email links working alone. Existing installations remain off until their owner
enables provider sign-in at `/auth/settings/identity`; only the first successful
setup link enables it automatically. The shared provider network transport uses
workerd's manual redirect mode and refuses every 3xx.

The fixed link callback is `/.well-known/rer-link/callback`, and OIDC returns to
`/auth/oidc/auth/callback`. Re-link and unlink need fresh app-local owner proof;
provider identities do not grant membership or ordinary roles. An explicit
`idp` owner-claim setup mode can consume a verified single-use installation owner
grant. See [the application link protocol](../modules/dependencies/README.md) and
[identity providers](../modules/operator-auth/identity/oidc/README.md).

## Existing installations

`0002_operator_auth.sql` adds the operator-auth tables, including OIDC
correlations, while preserving existing operators, sessions, articles, jobs and
schedules. Existing legacy sessions do not authenticate. Preserve existing
operator rows for migration and audit; invite prior staff through the current
operator flow with explicit roles. No automatic import elevates historical
operator rows. Removing them is a separate owner data decision.

`0003_invitation_cancellation.sql` adds a durable record and guard for cancelled
pending invitations. Apply it before using `/auth/invite/cancel`; cancellation
invalidates outstanding links without deleting operator history and cannot be
reversed by the active-operator reactivation API. Keep this migration and ledger
when rolling application code back or pruning expired credentials.

## Personal data and erasure (reference example)

`people`, `person_notes`, `person_files` (bytes in the `FILES` R2 bucket) and
`audit_events` are a small example of an entity that holds personal data
(migration `0015_people.sql`). Seeds replace them with their own entities.
`src/core/features/people/erasure.ts` declares the entity for Base's
`modules/erasure`. Every route is same-origin and limited to owners and admins:

| Route | Effect |
| --- | --- |
| `POST /api/people` | Create a person (`name`, `email`, `details`). Sends a welcome mail through the configured mail provider. |
| `POST /api/people/:id/notes` | Add a note. |
| `POST /api/people/:id/files?name=FILE` | Attach the request body as a file. Its R2 key is opaque. |
| `GET /api/people/:id/export` | The person's own export, with file bytes. |
| `GET /api/people/:id/erasure` | Preview: counts only. |
| `POST /api/people/:id/erasure` | Erase. The body must be `{"confirmation":"erase <id>"}`. Answers 200 with the completed receipt, or 202 while it continues on the queue. |
| `GET /api/erasures/:id`, `POST /api/erasures/:id/resume` | Read or resume a receipt. The cron sweep also resumes unfinished erasures. |
| `POST /api/operator/import/{uploads,plan,apply,status,reconcile,undo}` | The owner's single reviewed import door; see [IMPORTING.md](IMPORTING.md). |
| `GET /api/operator/import-export` | People JSON accepted unchanged by the door; excludes notes, files and access. |
| `GET /api/operator/import-history`, `GET/POST /api/operator/import-settings` | Owner-only approvals, disabled-by-default Business imports and permanent key revocations. |
| `GET /api/erasures/journal` | The import erasure journal: receipt id, stores touched with row counts, time. No erased values. |

Erasure deletes the person, notes, files and their bytes, plus any historical
development mail stored for the person. Audit rows stay, relabelled
`erased:<random>`. Each deleted row is written to portability's erasure
journal, so `rer import` never brings one back into a store that knows the
erasure. To restore an archive made before an erasure, pass the latest archive as
`--journal FILE`: the restore leaves out the people erased since, takes rows that
lost a detail since from the later archive, keeps a lasting yes that was taken
back and the agents' pause as the later archive has them, and says by table what
it did. A tool with its own stop or consent tables names them under
`contactStops` in its archive policy. An old archive restored into a brand-new store without that
journal cannot be recognised: whoever was erased after it is back, and the
restore says so with the archive's date.

For each relayed agent decision, the Business holds only the 17-key public
projection, including raw resource URIs for records the decision touched.
Only the owner of the Business can read this copy. Erasing the record purges
its live projection through the next tombstone pull; unpairing, re-pairing or
stopping this seed purges its Business-held copy. The seed keeps no additional
copy beyond its own audit and the bounded relay feed (one row per decision).

Erasing a person also erases them from import custody (migrations
`0018_import_kit.sql`, `0019_people_imports.sql`,
`0020_import_erasure_append_only.sql`, `0021_import_preparation_steps.sql`,
`0022_import_stream_sources.sql`, `0026_import_custody_replace.sql`,
`0027_import_erasure_progress.sql` and `0028_import_door.sql`).
For an imported person the D1 erasure commits with import-kit's
`retireD1ImportCustody`: their
records become tombstones and door snapshots are withdrawn. A pending apply
then answers `410 snapshot_withdrawn`. A first pending baseline can be rolled
back before reviewing a clean source; a completed lineage whose head was
withdrawn still refuses new plans (see [IMPORTING.md](IMPORTING.md)). A source upload named exactly their email is retired whole (its rows stay, its
undo and resume end). Matching is exact; a name is never used. Each erasure
appends one journal row, which nothing can rewrite. That batch also writes
portability's redaction checkpoint, so with `--journal` an archive made before
the erasure takes its import history, agent calls and audit entries from the later
one, without the erased values. Their ids also leave other people's imported reactions;
when those span more imports than one request rewrites, the erasure answers 202
and queues the next bounded step until it completes. The request and where its
redaction stands (job ids and revisions, never a value) are kept in
`person_erasure_redactions` (migration `0023_person_erasure_redactions.sql`),
so an erasure whose request or queued step is lost (a restart, a failed send)
is taken over by the cron sweep and finishes without being requested again;
repeating the request takes it over at once. The person's erasure deletes that
row.

## Verification

`pnpm run test:operator-auth` runs one-import shared conformance against the
real consumer auth routes and Hono private guard with real workerd/D1, followed
by emitted Worker integration/browser checks. Test-only outbound transports
capture provider requests; the production build contains no test routes. The
checks cover fresh setup, prior-data preservation, private HTTP and generated
server-function admission, replay/revocation, Queue/Cron behavior and browser
navigation.

`pnpm run verify` also invokes the rendering verifier using real operator-auth
sessions, then the local setup and browser journeys. This reference has no
BASE-ACCESS-002 baseline reporter registration mechanism; the transport matrix
is local test evidence, not a claim of a reported shared-baseline result.
Hosted secrets, provider delivery, real IdP login and deployment remain
separate checks.

## Managed local runtime

Use `rer preview` for fixed production output or
`rer dev` for live HMR. The first invocation stays in the
foreground. A compatible repeated invocation verifies the registered server,
prints readiness and exits. Stop with
`rer preview --stop` or `rer dev --stop`
before build, verification, reset or data transfer. Both retain the owner,
canonical local state. The default idle timeout is 12 hours
(none while the project declares scheduled triggers) and
the combined machine cap is ten servers. Bounded preparation uses the shared
heavy-job queue. See [RUN-LOCALLY.md](RUN-LOCALLY.md) for timeout, reuse,
capacity, sign-in and CI policy.

The typecheck stage of `pnpm run verify` uses checkout-local, gitignored
`.cache/typecheck.tsbuildinfo`; deleting it forces a full check, while
`pnpm run build` still builds the real Worker and assets.

## Scheduled policy approvals

After signing in as the owner and finishing setup, open `/app/policies` from the
operator app. Review the complete definition, permitted actions/scopes and hash,
then approve that exact version. Revoke at any time; changes require reapproval.
The reference starts with an unapproved policy to deactivate members with no OA
sign-in in 90 days. This measures session creation, not domain activity. The
Worker cron records every attempt and performs only approved bounded actions.
Owners can inspect approvals and run outcomes on that page. Audit records bind
`policy:<id>@<hash>`, approving owner and unique run id to each committed action.
See [the policy design](../modules/operator-auth/SCHEDULED-POLICY.md) for adoption.
