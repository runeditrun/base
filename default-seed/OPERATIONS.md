# Operating this reference

To move people between installations, open the signed-in owner's import door first:

```text
/app/import
```

Choose **Export people** on the source, then upload that unchanged JSON file in
**Move your people in** on the destination. Review the counts, differences and
rejections, check the approval box, and choose **Apply reviewed import**.
Reconcile checks the native records; the same history offers Undo. Business
imports are disabled until the owner enables them, and owner imports work while
Business is off. See [IMPORTING.md](IMPORTING.md) for the complete local journey.

Use Node 22.20.0 and pnpm 10.12.4. Run public operations from this seed's
checkout root with `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION` (`rer VERB` below; a person may install
a bare `rer` with `npx -y @runeditrun/rer cli install`). `rer dev` alone launches
a fresh checkout for review. `VERSION` is one rer version for the whole session: the newest npm has listed for at least 10 minutes, which the first command in `RUN-LOCALLY.md` prints (`@latest` can name a version npm cannot install yet for minutes after each publish). See `RUN-LOCALLY.md` for complete flags, output,
state and exit behavior.

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Use the setup prompt instead of the owner-email flag when entering the real
mailbox. Open the `RER_OPEN` URL printed by `dev` on this computer; the app opens
signed in as the owner. Application mail is silently suppressed in development
and demo. Stop `dev` with
`rer dev --stop` or Ctrl-C, and stop `preview` with
`rer preview --stop` before build or verification.

```sh
rer build
rer reset --yes
# Developer-only installation archive backup
rer export --output exports/installation.rer
# Developer-only installation archive recovery
rer import --input exports/installation.rer --yes
rer deploy
rer describe
```

Before a deploy, run the tests of the files you touched and `rer build`; add
`rer deploy --dry-run` to validate the real target. `rer verify` is the whole
suite and runs in CI, so do not run it locally before a deploy.

`rer deploy --dry-run` validates and builds locally without
provider requests. Real deployment requires privately supplied
`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, declared owner/session/setup
secrets, and the production mail settings declared in `deploy.json`.
Supply the mail settings through the deploy environment or an owned
`--env-file`. Follow the
owner-account deploy-kit instructions under `scripts/base-cli/modules/deploy-kit`.
Local checks do not establish provider acceptance, inbox delivery or hosted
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

## Developer-only installation backup and recovery

The separate developer-only archive fallback uses the shared portability module. All supported
D1 domain rows, including durable jobs and schedule records, are included;
owner/auth, historical development mail, bookkeeping, private settings, queue delivery attempts and
runtime caches are excluded. Import verifies the archive and restores
atomically into an empty destination. Confirmed reset preserves exports. Run
setup after restore to establish a fresh owner and local configuration. Every
first-party seed verifies export/import/export equivalence across supported
resources. Remote transfer is supported only where the adapter declares
complete resource coverage.

Canonical local data is `.wrangler/state`; generated settings are private and
remain outside source control. Development sign-in is local only. A process with access to the private
settings and checkout key can sign in as the owner. Setup and dev preserve existing owner/data and exact
private settings; they do not rotate secrets implicitly.

Preserve applied migration history. Schema changes require forward migrations
and verified transition and recovery. Never commit account credentials,
owner secrets or local resource identifiers.
