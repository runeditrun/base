# Foundation operations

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

Start a fresh copy with one line: `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev just-every/run-foundation`
(set up only: `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION setup just-every/run-foundation`; without
Node, `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-foundation`).
It clones, installs, sets up a local owner and starts the app; to start it again
later, run `cd run-foundation && npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev`. Run all other
first-party operations from the composed, runnable edition checkout the same way
(`rer VERB` below is `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION VERB`; a person may install a bare
`rer` with `npx -y @runeditrun/rer cli install`). `VERSION` is one rer version for the whole session: the newest npm has listed for at least 10 minutes, which the first command in `RUN-LOCALLY.md` prints (`@latest` can name a version npm cannot install yet for minutes after each publish). The detailed flags and
effects are in `RUN-LOCALLY.md` and `SEED-COMMAND-CONTRACT.md`.

To install for a real owner instead, run the verbs yourself inside the checkout:

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Use the setup prompt instead of the owner-email flag when entering the real
mailbox. Open the printed `RER_OPEN` link to sign in as the owner. Development
and demo mail is silently suppressed. Stop `dev` with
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
rer import --input exports/installation.rer --yes
```

These commands save and restore a supported installation archive. They do not
use the reviewed import door or provide its plan, reconciliation and Undo.
Archive restore requires an empty destination and explicit confirmation. Use
the signed-in import door when bringing records in.

Use `rer describe` to inspect the checkout's actual
capabilities. `rer check --profile first-party` validates the
declared command contract; it does not run application journeys or contact a
provider.

## Local data and recovery

Setup and development use explicit owner identity and real local migrations.
Dev and preview use the same owner and canonical `.wrangler/state`. Local dev
sign-in uses the checkout’s private key; keep `RER_OPEN` private. Private
settings are kept in `.dev.vars` with mode 0600 and are not copied into build output.

Local export creates a private archive with an integrity receipt and explicit
exclusions. The foundation has no product-domain tables or background jobs; an
edition's archive contains the supported domain tables and resources that its
adapter declares. Owner/auth, outbox, bookkeeping, private settings and
transient runtime state are excluded. Archive restore validates and restores atomically
into an empty destination; confirmed reset preserves export archives. Run setup
after restore to establish a fresh owner. Each first-party seed verifies local
export/import/export equivalence across its supported resources. Remote transfer
is available only when the adapter declares complete resource coverage.

Preserve ambiguous state and applied migration history. Never place a remote
credential, owner secret or local resource ID in source. A schema change needs
a forward migration and verified transition/recovery.

## Deployment

`rer deploy --dry-run` validates the real owner-account
deployment declaration and builds locally without provider requests. Real
deployment requires privately supplied `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN` and the declared owner/session/setup secrets.
Choose outbound mail explicitly in an owned mode-0600 `--env-file`:
`MAIL_PROVIDER=none` needs neither `MAIL_FROM` nor `MAIL_API_KEY`. The deploy
reports mail off and names `rer signin`, the existing owner sign-in command
which requires the deploying account's credentials and owned deployment record.
Email sign-in and invitations remain unavailable; nothing is sent. For enabled
mail, set `MAIL_PROVIDER=resend` (or `sendgrid` or `cloudflare`), a real verified
`MAIL_FROM`, and `MAIL_API_KEY`. Cloudflare additionally needs a declared
`MAIL_ACCOUNT_ID` binding. Missing enabled-provider inputs still refuse. Do not
combine `none` with sending credentials. A missing provider never means off.
Follow the owner-account deploy-kit
instructions under `scripts/base-cli/modules/deploy-kit`; account scope,
resource ownership, migrations, receipt and health checks are defined there.
Local validation does not prove hosted acceptance, provider delivery or remote
health.

### Where mail settings go

Never edit `deploy.json` or Wrangler vars for mail. From a computer connected to
the Business, a plain `rer deploy` asks the Business for this tool's sender
itself. An agent that called `rer business call mail.sender` writes the
answer's `MAIL_PROVIDER`, `MAIL_FROM`, `MAIL_RELAY_URL`, `TEXT_RELAY_URL`
(and `MAIL_SUBSCRIBE_SITE_KEY` when given) and `MAIL_API_KEY`, exactly as
given, one per line into an owned mode-0600 env file, runs
`rer deploy --env-file FILE`, then deletes the file. The company's own provider
settings go in the same file the same way. rer binds each of these names as
given, over the defaults the checkout ships, whether or not `deploy.json` lists
them. A Worker already deployed keeps the mail settings it holds: change them
with `rer deploy --env-file FILE --set-secret` and the names that change.

— Codex, 2026-11-15T03:31:15Z
