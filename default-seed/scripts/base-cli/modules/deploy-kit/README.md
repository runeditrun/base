# Base deploy kit

Dependency-free ESM provisioning, migration, upload and authenticated health checks for declared Cloudflare Workers targets. Node 22.12+. This module does not read `.env`, git credentials or provider configuration, and never Wrangler's login by itself: `rer` can run it on the owner's (see Owner account). Actual hosted qualification remains pending owner inputs; local tests use provider fixtures only under `tests/` and real SQLite for migration/data behavior.

## Stage interface: IF-057-STAGE-v1

The fixed commands run with Base checkout root as cwd:

```
node modules/deploy-kit/prepare.mjs
node modules/deploy-kit/cli.mjs deploy
node modules/deploy-kit/cli.mjs health
```

`default-stage.mjs` exports these arrays. Prepare runs in a separate ephemeral **credential-free Linux job**. Deploy and health run from a reviewed trusted controller checkout in a fresh job. The project checkout, dependencies, scripts, build process, parent processes and filesystem must never coexist with provider/mail/evidence credentials or controller configuration. Environment clearing alone cannot enforce this. The workflow must use `persist-credentials: false`, have no provider/mail/evidence secrets or OIDC in prepare, not mount controller directories, and not place controller code in the project checkout. The prepare isolation environment marker is a workflow assertion, not a security sandbox.

Prepare runs `pnpm install --frozen-lockfile` then `pnpm --dir default-seed build`. It packages the actual Vite `./dist/server` modules/main, `./dist/client` assets and D1 SQL. It verifies clean source before and after, rejects links/special files, and writes one bounded inert JSON artifact outside the source tree. It never reads provider inputs. Unsupported module formats fail explicitly.

The packer supports the pinned Cloudflare Vite plugin 1.54.5 legacy `wrangler.json` output: `no_bundle: true` and `rules: [{type: "ESModule", globs: ["**/*.js", "**/*.mjs"]}]`. It follows Wrangler 4.129.1's module discovery for those rules plus its default Text (`.txt`, `.html`, `.sql`), Data (`.bin`) and CompiledWasm (`.wasm`) rules. This retains lazy JavaScript chunks and additional runtime modules. `.vite/manifest.json`, `wrangler.json`, source maps and other files outside those rules are build metadata, not upload modules. The full build tree still undergoes regular-file and size checks. Bundled output, alternate rules/module roots and disabled module discovery are refused; adapting a new build contract is explicit. JSON remains an unsupported artifact module type.

Inputs to prepare (allowlist these, do not spread runner environment):

- `RER_DEPLOY_SOURCE_SHA`: trusted exact 40-hex checkout SHA.
- `RER_DEPLOY_RUN_ID`, `RER_DEPLOY_RUN_ATTEMPT`: trusted decimal strings.
- `RER_DEPLOY_ARTIFACT`: absent absolute output filename outside checkout.
- `RER_PREPARE_HOME`: absent private directory outside checkout.
- `RER_PREPARE_ISOLATION=ephemeral-credential-free-job` and PATH.

The trusted controller must verify artifact-service run/source custody and obtain the SHA-256 digest independently. An artifact's identity fields or prepare stdout do not attest themselves. Deploy and health accept those same four identity/artifact inputs plus `RER_DEPLOY_ARTIFACT_SHA256`, `RER_DEPLOY_RECEIPT`, and **only** `CF_THROWAWAY_ACCOUNT_ID`/`CF_THROWAWAY_API_TOKEN` as provider inputs. They parse artifact bytes; they do not execute or import candidate code. The evidence token belongs only to a separate fixed persistence step. `NODE_OPTIONS`/`NODE_PATH` must be absent before Node starts, not merely checked afterward.

Worker names are `rer-base-stage-<run-id>`, with `-db` D1 and `-jobs` Queue. The exact account's authenticated workers.dev subdomain defines the origin. There is no arbitrary URL/command/name workflow input. Default-seed requires D1, JOBS and its ten-minute Cron only. No unrelated mail credential is required.

The maintained default-seed `/health` returns the existing `status: 'ok'` plus this deployment identity after its real D1 readiness check, built by `deploymentHealth(env)` from `foundation/runtime/deployment-health.ts`:

```js
{ ok: true, version: env.RER_DEPLOY_VERSION, deployment: {
  sourceSha: env.RER_DEPLOY_SOURCE,
  fingerprint: env.RER_DEPLOY_FINGERPRINT,
  versionId: env.RER_VERSION.id,
} }
```

Assets upload with `run_worker_first: true` (`RUN_WORKER_FIRST` in `render.mjs`). Every request reaches the Worker first, so the seed's routing, origin admission, `no-store` document policy and private-path refusals decide what is served, and the Base delivery producer accepts no other setting. A built file therefore reaches the browser only through the Worker: seed entries call `staticAssetResponse(request, env)` from `foundation/runtime/static-assets.ts` first. After the deploy identity passes, health requests one built file (the first artifact asset that is neither an HTML document nor under a dot path) without credentials, polls a missing asset after upload within the smaller of 60 seconds and the remaining readiness window, replays 5xx and transport failures at most once, and fails with `asset-http-failed` unless it answers 200; the result is recorded as `health.asset`. `rer verify` serves the local build with the same setting (`cli/hosted-output.mjs`).

`RER_DEPLOY_VERSION` is the checkout's root `package.json` version, recorded as the artifact's `source.version` and bound only when the package has one. The controller supplies the public variables and Cloudflare version-metadata binding. The parent owns default-seed source/types, package scripts, shared manifests and workflows. Keep the staged-deploy descriptor blocked until the three-stage isolation and actual build/health integration pass; the original deploy-then-health executor cannot safely run installation/build with its credentials.

## Reconciliation and repeats

`deploy({api,plan,artifact,artifactSha256,previousReceipt,env,fetch})` is the shared implementation for deploy and stage. Plans are controller-owned and validated; do not derive a secret-bearing plan from executable project configuration. `defaultStagePlan` demonstrates the full schema. Optional R2 `{binding,name}`, Queue `{binding,name,consumer?}`, DO `{binding,className,storage:'sqlite'|'classic'}`, and secret `{binding,environment}` declarations are supported. New DOs must use SQLite; existing classic namespaces are reusable. Namespace creation occurs through Worker upload migrations, with old/new migration tags, then authenticated namespace readback. No namespace create endpoint is invented. Cron and queue consumers reconcile after Worker creation. Conflicting consumers and resource identities fail; resources/data are never deleted.

Cron reads require the documented `result: {schedules: [...]}` envelope, including valid unique Cron strings; bare arrays and partial/malformed results fail. Before changing an existing Worker, deployment reads its schedules and rejects any Cron outside the requested plan with `cron-drift`, before resource writes, SQL migrations or Worker upload. Trigger reconciliation repeats that read before any trigger write. This applies to ordinary changed-source upgrades with or without a prior receipt. The kit may add requested schedules; it never intentionally removes existing schedules. Removing a Cron from the plan while it still exists remotely requires a separate reviewed removal first. The set is written, after workers.dev activation, only when the listed one differs from the declared one. An update whose list is already right leaves it alone, because Cloudflare [can miss scheduled runs until a written set has spread](https://developers.cloudflare.com/workers/configuration/cron-triggers/), up to 15 minutes by its documentation. Two cases write a matching set again: the version being replaced reported no `scheduled` handler, or the deploy runs with `RER_REAPPLY_SCHEDULES=1` in its environment. Use that switch for a schedule that is listed but does not fire, once 15 minutes have passed since the last write; it works without a new upload and starts that wait again. After a write the kit reads the exact schedule set back and checks that the active deployment identity remained stable. A declared Cron also requires the authenticated active version to report a `scheduled` handler; absent detection fails with `missing-scheduled-handler`. These checks establish provider configuration, not proof that a scheduled invocation has executed. Dispatch is the provider's. The following account-specific observation is historical and unverified here; no independent receipt is retained in this repository. On the RunEditRun account (11 October 2026) a correctly registered Cron started only at the account scheduler's next refresh, observed 60 to 106 minutes apart, so a first tick can arrive well after Cloudflare's documented 15 minutes; a cleared schedule keeps running, and a deleted Worker keeps being invoked (as `internalError`), until a later refresh. A redeploy keeps the existing dispatch: the first run after it executes the new version. Judge first-deploy Cron by the seed's own scheduled-run record, not by a short watch. An ordinary redeploy restores missing schedules even when the Worker version is unchanged. Health checks and read-only repeat verification require the exact desired schedule set without writing it. Callers must serialize deployments and out-of-band schedule edits for a Worker: the provider schedule replacement API offers no conditional update in this interface.

`workerConsumerScript(consumer)` (also exported from `index.mjs`) decodes Worker consumer identities from either documented `script_name` or the observed GET response string `script`. It returns the exact name using the plan's resource-name grammar, or `null` for missing, malformed, conflicting, or non-Worker identities. If both fields are present, each must be valid and both must agree; a malformed alias is never ignored. Reconciliation checks every consumer on queues with a requested consumer before any trigger write and rejects foreign or duplicate consumers. Writes continue to use the documented `script_name` request field. Read-only health and retained-receipt repeats accept either response variant without repairs.

D1/Queue/DO account listings fully paginate with bounded page/request budgets. R2 follows provider cursors. Missing pagination evidence, duplicate names, permission errors, partial success, redirects and transport failures fail visibly. Requests go only to Cloudflare's exact account API. Requests have a 30-second timeout plus, for a request that sends a body, the time its bytes need at 40 kB/s (a 12 MB Worker upload gets about 5 minutes), and a bounded response size. `RER_UPLOAD_MIN_KBPS` sets that slowest uplink in kB/s: lower it for a slower link, and the timeout failure names the limit, the bytes and this setting. Before any HTTP status, GET/HEAD reads and writes that provably failed before connecting (DNS failure, connection refusal or connect timeout) may retry, within the request budget. A write gets one retry inside its original timeout. A read gets up to three tries: 15 seconds, 15 seconds and then 30, so a read that is never answered fails after 60 seconds; caller deadlines and cancellation still apply. D1 ledger queries are reads too, although they are sent as a POST. A read that Cloudflare answers with 429 or a 5xx is read once more within the same time and budget, after `Retry-After` when it gives one; a `Retry-After` beyond the time left ends the read at once with that answer. A write is never repeated because of such an answer. Other HTTP responses, failed response-body reads and ambiguous write failures are not replayed. Two scoped exceptions share the original request timeout and budget: content-addressed asset session/upload requests retry a 5xx or transport failure (including a broken response body) once; owner-account removal retries GET/DELETE 5xx responses up to three attempts, with bounded backoff, and treats a retried DELETE 404 as absent before the normal absence readback. Final asset failures name the built path and HTTP status (or missing status). Removal failures name the count and resources still present or not yet confirmed absent, retain their ownership proof, and give the same removal command to finish. Asset upload tokens are used only on the documented same-account assets endpoint.

The first receipt binds source commit SHA and tree, artifact/config SHA-256, effective deployment fingerprint, account/Worker, actual resource IDs, migration hashes, secret names and active provider deployment/version/etag. It contains no secret value. The CLI creates it exclusively at mode 0600 before the first health request; it is an identity receipt, not a claim that health passed (health attempts are added afterwards, see below). A failed health request still exits nonzero, while the retained identity allows the next explicit invocation to authenticate state without another upload. For the second deployment use the **same artifact, run/attempt and receipt**. Current provider state must match the prior receipt. The kit performs no resource creation, Worker/asset upload, SQL mutation, Cron/consumer update, or secret rewrite when unchanged. Read-only D1 queries use the provider's POST query transport; a POST is not by itself a database mutation. The receipt remains byte-identical on a repeat. Missing resources, drift or stale state fail without repair during this repeat.

Opaque existing secrets are preserved by name and strict binding inheritance; values are never fetched or compared. Missing declared secrets are supplied in the upload metadata in memory only. Rotation is a separate explicit operation (owner-account mode: `rer deploy --set-secret NAME`); changing an input value does not overwrite a deployed secret. No temporary secret files are used.

Health independently reads current deployment/version/settings, resources, namespaces, schedules, consumers, secret presence and migration history. It requests only the authenticated account-derived `/health`, without credentials, rejects redirects/malformed/unhealthy/stale identity and reads deployment identity again afterward. A healthy answer naming another Worker version (an edge still serving the version before a secret change) is asked again within the window.

`health.mjs` is Base's one health verifier. `waitForDeploymentHealth(url, options)` (formerly `deployment/health.mjs`) gives a newly published route and its bindings one bounded window, 30 seconds by default: only 404, 503 and network failures are retried, every other status and every redirect is terminal, and the final error states the last result. The standalone `health` command probes `/health` once; transient failures are recorded as failures without a retry. The library `verifyHealth` retains its bounded readiness window. After an upload, `deploy` uses the recorded readiness wait described below.

## Owner account

Owner-account mode deploys a seed to the owner's own Cloudflare account. It needs only two inputs: `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, and an account without a workers.dev subdomain gets one first (see below). On a first deploy it also needs the secrets the seed declares. It never reads `CF_THROWAWAY_*` or `RER_DEPLOY_*` or `.env`. The throwaway stage above is unchanged and remains the proof path.

**The owner's own login.** When neither the environment nor an `--env-file` gives a Cloudflare credential, `rer deploy`, `rer signin`, `rer smoke` and a seed's hosted export use the login the checkout's Wrangler holds on this computer. `rer cloudflare` checks this login and the selected account. Only the owner approves a login. To end it, the owner uses the original login method on the same computer, in the same folder and home, and checks the result at Cloudflare. Stop does not revoke this access.

- The account is the one `CLOUDFLARE_ACCOUNT_ID` names, else the one in the environment's deployment record, else the login's only one. With several and neither of the first two, rer lists them and changes nothing.
- An explicit credential wins, and under a Business grant the login is not asked for.
- With a rer home of its own (`RER_HOME`, or a `.rer-home` above the checkout) a folder has its own login, in `<home>/config/.wrangler/config/default.toml` (mode 0600, ignored by git), whatever `HOME` and `XDG_CONFIG_HOME` the caller has: a company's owner and its sealed manager find the same one, and two companies can use two Cloudflare accounts. `--use-keyring` is refused there. Without a rer home it is the login Wrangler keeps for this user.
- rer asks Wrangler for the token (`wrangler auth token --json`), keeps it in memory for one command and stores none. It is not in `process.env`, so a build does not inherit it. A custom deploy hook and a hosted export script receive it in their environment, as they receive a token set by hand.
- `cloudflare-login.mjs` holds the login for the command. When Cloudflare refuses the token itself (401, or codes 10000 and 9109), the client asks Wrangler for a new one and sends that one request again: a request refused that way was never applied. Without a new token the refusal stands and the command stops as on any refusal.
- A tool with its own deploy hook and a pinned rer from before this gets the account and a token in its environment from the launcher (`global/cli/pinned-login.mjs`). That rer cannot renew it.
- The login reaches everything Cloudflare lets Wrangler reach, in every account the person can use, and carries no DNS edit permission. A token for one account (below) is narrower.

```
pnpm build                       # the seed's own build, from a committed tree
node <kit>/owner-cli.mjs deploy --declaration deploy.json --environment production [--product <dir>] [--state <file>]
node <kit>/owner-cli.mjs health --declaration deploy.json --environment production
```

The owner deployment declaration may set top-level `"productDirectory": ".rer/deploy/product"` for a product staged by the build or deploy hook. It must name a normalized checkout-relative subdirectory: no absolute path, backslash, empty, `.` or `..` segment. The directory must exist after the build or hook, with no symlink on its path. rer reads this field and passes `--product` only to the kit's packaging commands (`local-plan`, `deploy` and `health`). A public dry run runs the build lifecycle instead of the custom upload hook. A hook that invokes the kit itself still supplies `--product` on its own invocation; the wrapper reads the declaration for its own steps. Omitting the field keeps packaging at the checkout root. State, root ownership, secret changes and removal keep their existing locations and behavior; dry run needs no credentials and never reads target secrets.

The seed declares bindings, never names:

```json
{ "version": 1, "project": "runeditrun/penny", "compatibilityDate": "2026-09-08", "compatibilityFlags": ["nodejs_compat"],
  "d1": [{ "binding": "DB" }], "r2": [{ "binding": "FILES" }], "kv": [{ "binding": "CACHE" }],
  "queues": [{ "binding": "JOBS", "consumer": { "batch_size": 10, "max_retries": 3 }, "deadLetterQueue": "JOBS_DEAD" }, { "binding": "JOBS_DEAD" }],
  "durableObjects": [{ "binding": "ROOM", "className": "Room", "storage": "sqlite" }],
  "secrets": [{ "binding": "AUTH_SECRET", "environment": "AUTH_SECRET" }], "crons": ["* * * * *"],
  "vars": { "MAIL_PROVIDER": "sendgrid" }, "originVar": "APP_ORIGIN" }
```

rer deploys the Worker with the declared `compatibilityFlags` plus `global_fetch_strictly_public`, so its `fetch()` reaches a sibling Worker's workers.dev address on the same Cloudflare account (without it Cloudflare answers 404, error 1042). A seed that declares `global_fetch_strictly_public` or `global_fetch_private_origin` keeps exactly its own list.

For the built-in `rer deploy`, `deploy.json` decides the Cron Triggers when it declares `crons`, including an explicit empty list. Otherwise rer reads `triggers.crons` from the Worker build's Wrangler config. If the build omits `triggers.crons`, rer reads the source config used by `rer dev` (`wrangler.jsonc`, `wrangler.json`, `wrangler.toml` or a deploy template). An adapter with `scheduled: false` disables discovery. Rer reports the discovered triggers before uploading and includes them in the dry run's `scheduled triggers` count.

Names are deterministic. The Worker is `<last segment of project>-<environment>`, for example `penny-production`. Each D1 database, R2 bucket, KV namespace and Queue is `<worker>-<binding in lower case, _ as ->`, for example `penny-production-db` and `penny-production-jobs-dead`. Durable Object namespaces belong to the Worker and are created by its upload migration. `originVar` receives `https://<worker>.<account subdomain>.workers.dev`. Migrations come from the product's `wrangler.jsonc` declaration for `DB.migrations_dir`, using the same lookup as native archive/migration checks. The directory must stay within the product. Without a declaration, packaging retains `migrations/core/*.sql`. A name over 63 characters is refused, not shortened. The owner uploader takes Wrangler's `limits` (`cpu_ms` and `subrequests`) from the settings carried into `dist/server/wrangler.json` by the seed build. A CPU override is uploaded on Workers Paid, and deploy reapplies the configured limit if it drifts. Workers Free omits the CPU override. If the account settings cannot confirm the plan, deploy stops before provisioning. The offline plan shows the configured Paid limit.

Cloudflare asks for a payment card before an account can use R2. An app that also runs without files adds `"optional": true` to its bucket, `"r2": [{ "binding": "FILES", "optional": true }]`. When Cloudflare answers that the account has no R2 (HTTP 403 with 10042 and no other code), deploy leaves that binding out, reports it as `bucketsLeftOut`, and the same deploy adds the bucket once R2 is turned on. No other answer leaves a bucket out: a token without the R2 permission, an unfamiliar error and an account that lists buckets but cannot create one stop the deploy. A bucket this deployment recorded or its live Worker binds is never left out: with R2 off, that deploy stops and the live version keeps running. The key is not part of the uploaded plan, so declaring an existing bucket optional changes nothing for an installation that has it. An unfinished upload is finished as it began; the deploy after it adds the bucket. `--put-back` to a version from before the bucket is refused (`put-back-resource-changed`): deploy that commit again instead, which keeps the bucket bound. An rer without this key refuses the declaration, so raise the pin in the same change. A declaration without the key plans, uploads and fingerprints exactly as before.

A declaration may also bind another owner-deployed Worker and may keep its own workers.dev route off. Both keys are optional, and a declaration without them renders and fingerprints exactly as before:

```json
{ "services": [{ "binding": "PENNY_EGRESS", "project": "runeditrun/egress-service", "entrypoint": "Optional", "allowedHosts": ["hooks.example.com", "*.example.org"] }],
  "workersDev": false }
```

A service's Worker name is derived from its `project` and this deploy's environment, so the example above binds `egress-service-production`. `allowedHosts` becomes the binding's `props` (`{allowedHosts}`), which the bound Worker reads as `ctx.props`. The binding is uploaded and read back like every other binding, so a changed `props` is reported as `binding-readback-mismatch`. Before any write, deploy reads each bound Worker. If it is absent, deploy refuses with `service-worker-missing` and resource `service:<worker>`; deploy that Worker first. `workersDev: false` keeps the route off: an enabled route is switched off on upload, the receipt's `origin` is `null`, and health uses provider readback only, because there is no public `/health` to request. [modules/egress-service](https://github.com/runeditrun/base/blob/main/modules/egress-service/README.md) is the Worker this exists for.

A declaration may add a companion public Worker for a product with two hostnames: `"publicWorker": {"suffix": "page", "hostSetting": "PAGE_HOST", "appHostSetting": "APP_HOST", "serviceBinding": "PUBLIC_PAGE_WORKER"}` ([public-worker.mjs](public-worker.mjs)). The plan adds `<project>-<suffix>-<env>` with the app's artifact and resources, its Durable Object bindings on the app's script (`script_name`), every declared secret but the owner setup token, and no crons, queue consumers or migrations. Both Workers get both hostnames as vars, and the app binds the companion as a service. On a first install the companion's modules go up unbound before the app's upload; after the app's deploy the companion is uploaded with its bindings, read back and routed on workers.dev, and recorded under `owned.publicWorker` and `receipt.publicWorker`. Removal deletes it first. Ownership follows the app's rules: a same-named Worker this record never created is `resource-name-collision`, a recorded one that is gone is `owned-resource-missing`, and one whose deployment changed is `owned-resource-replaced`.

`ownerTarget`, `ownerPlan`, `ownerDeploy` and `ownerHealth` (exported from `index.mjs`) are the same steps for a seed's own script. A seed script can compute vars before calling `ownerPlan`. Pass `statePath` to `ownerTarget` to resolve an existing deployment's recorded Worker; without a record it derives `<project>-<environment>` as before. The owner CLI uses that recorded name for owner finalization, redeploy, secret changes, health, sign-in and removal, including native uploaders that resolve a custom resource prefix. The record must still match the supplied account, project and environment, and provider identity checks still refuse a replaced Worker. A target mismatch names the recorded and requested Workers; use the original checkout, account and environment, or a new environment for a separate deployment.

Ownership lives in a state file, by default `.rer/deploy/<environment>.json` under the checkout (mode 0600). It holds the account, project, environment, the resources this kit created with their ids (for an R2 bucket, its creation date), the pending upload intent and its observed provider identity, and the last receipt. It holds no secret values. Keep it out of Git and keep it: it is the only proof of which resources the kit created. Back it up after each deploy; see "If the state file is lost" below.

- **Find or create.** Before any write, the kit lists every declared kind and checks the Worker. A name it created is reused. An absent name is created. A same-named resource it did not create is refused with `resource-name-collision` and the resource name; it is never adopted. Ownership collisions, missing first-deploy secrets and existing Cron drift fail before the first provider write. Provider failures may interrupt later writes; see partial failure and resume below.
- **Re-run.** The same build with matching settings writes nothing: no create, upload, migration, trigger or secret write, and the state file stays byte-identical. A later release that declares a new resource creates only that resource.
- **Partial failure and resume.** The kit records each create as `pending` before the request and `created` with the provider id after it. A failed create leaves `pending`. On the next run an absent pending name is created again, and a present one is refused as `uncertain-resource-create`, because a lost response cannot prove who created it. The command names the resource it found and preserves both it and the deployment record, without adopting, deleting or creating a duplicate. This is an ownership boundary: the current create interface has no durable request identifier that a later listing can corroborate. Inspect it: if it is the empty resource from the interrupted run, delete it and re-run. A Worker upload is recorded as created when the upload succeeds. When the upload's answer is a server error, a timeout or a lost connection, the same run reads the live Worker for up to 30 seconds and finishes the upload if it is serving; it never sends the upload twice. A definite refusal fails at once. After an interruption, the next run finishes an authenticated matching upload without creating another code version. Partial content-addressed asset uploads restart through a new upload session. If the response to the very first upload is lost, the Worker exists but is still `pending`. The kit records the upload's fingerprint before sending it. When an upload's response or its readback is lost (a first upload or a redeploy), the next run accepts the live version as this deploy's own only when it carries that fingerprint both as its `RER_DEPLOY_FINGERPRINT` binding and as its `rer-deploy:<fingerprint>` annotation: it records the live version id, deployment id and etag, then completes routing, triggers, receipt and health for that version. If the requested build changed, it uploads that new build instead. If no deploy of this environment has ever finished and two different builds in a row lost their answers, the next run uploads once more with `RER_IMPORT_DOOR` off, because no receipt shows what the switch was. Any other live version is refused, as `uncertain-resource-create` with no prior receipt and as `owned-resource-replaced` with one. If the uncertain Worker cannot be authenticated, inspect it and delete it only after confirming that it is the kit-created Worker and that its Durable Object data is disposable. Back up any needed data before deleting it. Migration claims keep the rules under Migration safety.
- **Drift.** A created resource that has gone is refused as `owned-resource-missing`; one replaced under the same name is refused as `owned-resource-replaced`. The kit never deletes or recreates them. This covers D1, KV, Queues and R2 (a bucket is identified by its creation date; a state file written before that was recorded keeps working and is not checked for that bucket). The live Worker's version ID, deployment ID and ETag must match the receipt before a provider write. A verified settings-only change updates that receipt during preflight. Immediately before the Worker PUT, the kit rechecks every saved resource identity, including resources omitted from the current plan, then the Worker identity. A replacement during provisioning or asset upload is refused before the upload intent or receipt is saved. An interrupted successful upload may resume only when the live version id, deployment id and etag match the identity saved immediately after that upload, or, when its readback was lost before that identity was saved, when the live version carries the fingerprint saved immediately before that upload (binding and annotation).
- **Settings-only changes.** Deploy and sign-in can record a fully serving successor to the recorded version under the same account and Worker name. They compare its runtime settings and every visible binding with the exact historical version in the receipt, require the recorded fingerprint binding, and verify the script ETag or compare the versioned entry point and module bytes. The deployment record is updated atomically and reports `settings-only change adopted`. A replacement, changed binding, or unverifiable history is refused. Use the checkout that deployed the live Worker or deploy to a new environment if ownership cannot be verified. Cloudflare reports opaque secrets by binding identity. Configure limits in the seed's Wrangler config for subsequent deploys. [Cloudflare version API](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/versions/methods/get/)
- **A pairing ended in Cloudflare.** Deploy and sign-in also accept a Worker whose Business trust (`RER_OWNER_CLAIM_ISSUER`, `RER_OWNER_CLAIM_INSTALLATION_ID`, `RER_OWNER_CLAIM_APP_ORIGIN`, `RER_OWNER_CLAIM_PUBLIC_KEYS` and `RER_BUSINESS_TRUST`) was deleted there, in one save or several. Every version since the recorded one must run the same script with the same runtime settings and lack trust settings the version before it held, and nothing else, so a secret replaced on the way is still refused. The record then drops the trust and the paired Business's installer key and holds `unpaired: true`; the tool deploys and signs in as an unpaired one. Its database still holds the agent policy that Business signed until `rer deploy --unpair` runs once. Trust that only `.rer/deploy/<environment>.secrets.env` still holds is not bound again; trust given in the environment, an `--env-file` or with `--pair` pairs the tool again. While only part of the trust is gone the refusal stays `owned-resource-replaced` and names the settings that are left and the commands that finish: `--unpair` takes off the rest.
- **Lost upgrade response.** An interrupted upload can resume when its saved upload intent authenticates the live version by the pending fingerprint binding and annotation, or by its saved provider identity. Otherwise deployment refuses the mismatch.
- **Going back.** `rer deploy --put-back VERSION_ID` goes back one release and keeps the record in step, so the next deploy works as usual. If it is interrupted, other changes are refused with the exact `--put-back` command that finishes it. A [Cloudflare rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) does not change the record: deploy and sign-in refuse with `owned-resource-replaced` and name the version that serves and the recorded one. When the version that serves is the one recorded before it, `--put-back` with that version checks it and records its deployment ([Going back](#going-back)). Otherwise the recorded version must be deployed again there. They accept that exact version under its new deployment, because a version's script, bindings and secrets never change. A checkout that lacks migrations its database already applied is refused with `changed-or-uncertain-migration-history`, the missing files and the commit of the last recorded deploy.
- **Settling listings.** Right after a create or delete, an account listing can briefly disagree with its own page counts (`provider-partial-list`: on 13 October 2026 D1's `total_count` lagged its rows by about 7 seconds after a create). Owner-mode deploy, health, removal, secret changes and sign-in discard such a snapshot and list again from the start for up to 120 seconds with a short backoff; a partial listing is never accepted. The same applies to the GET reads of a Worker's deployments and versions that settle a pending secret change.
- **One run at a time.** A deploy takes an exclusive lock file, `<state file>.lock`, for the whole run and removes it at the end, even after a failure. A concurrent run on the same state file is refused as `owner-state-locked` before any provider request. Locks record PID and process start identity. A new run automatically takes over a dead writer's lock using the same exclusive takeover guard as local operations; a live writer remains protected. Legacy PID-only deploy locks are also recovered when that PID is gone. After grant expiry, keep the deployment record. Reconcile any possible writes using the read-only checks below. Only once the outcome is known and another deploy is needed, use a fresh grant with the same checkout, account and environment.

The CLI prints JSON: refusal codes and resource names only, never inputs, tokens or provider bodies.
A refused provider call also carries `providerRefusal` on the thrown error: the call (`PUT /workers/scripts/<name>`) and Cloudflare's own codes and messages, with the account id and token removed and each message cut to 300 characters. `rer deploy` names it when a custom deploy hook fails on one.

A transport failure carries `providerTransport`: the operation, sanitized endpoint, attempt count, whether an HTTP status was received and a structural network reason. Both standard and custom-hook `rer deploy` failures name the call. If a Worker upload or schedule change may have taken effect, preserve the record and reconcile it with read-only checks before changing anything. This includes an interrupted companion upload, even when saving its identity failed. Final inspection checks the intended bindings and deployment identity. Endpoint details omit URL credentials, queries, account ids and R2 object keys; signed D1 import destinations are withheld.

Run site failures retain the same error diagnostic in human output and in
`siteDeploy` on both JSON failure events. `providerRequest` gives the failed
step, method, endpoint path with account and Worker-content identifiers replaced
by placeholders, elapsed milliseconds, effective per-call timeout limit, and a
network cause class or HTTP status. Response excerpts omit URLs and credentials
before being bounded to 2 KiB of UTF-8. An HTTP refusal keeps its status even
when reading its body or preparing an existing safe replay reaches the deadline.
The provider limit is 30 seconds per write plus the body's bytes at the slowest
uplink (`RER_UPLOAD_MIN_KBPS`, 40 kB/s by default), and 60 seconds per read over
its three tries, shared across its existing replays and body reads; the
remaining site readiness window can shorten it. The Worker deploy's 90-second
readiness window starts after route and trigger activation. It bounds the wait
for the Worker itself (`/health` and the built asset). Reads of Cloudflare's API
keep their own limit and take nothing from it. If one of them is never answered,
the version is live but not confirmed: `rer deploy` says so, exits nonzero and
names the same deploy command, which repeats the checks. An unchanged build is
not uploaded again. A build that differs each time is, and the record then keeps
the version before this release as the one `--put-back` returns to. Upload and initial version readback have separate bounds.
Asset upload buckets each get a separate call and name their batch position.

### rer deploy: inputs, the hosted owner, secret changes and removal

`rer deploy` runs these steps for a seed whose adapter uses `ownerDeploy` from `cli/deploy.mjs`.

- **Dry run.** Application `rer deploy --dry-run` runs the local build lifecycle and calls `owner-cli.mjs local-plan` to validate and print target names, binding names and migration names. It needs no credentials, makes no Cloudflare requests and changes nothing remotely. Missing local secret inputs are guidance for the real deploy; target secrets, permissions and remote readiness remain unchecked. The lower-level kit `dry-run` command retains its credentialed target-secret checks.

- **Inputs.** Declared secrets come from the environment, then `--env-file FILE` (an owned 0600 file of `KEY=VALUE` lines), which wins. For a secret the Worker does not hold yet, rer supplies the setup manifest's owner email (`emailField`) from the local setup's private settings, and for each secret field the manifest generates (`generate`) the value rer keeps for this environment in `.rer/deploy/<environment>.secrets.env` (0600, ignored by Git), else a fresh random value, which rer keeps once the Worker holds it (the one-time setup token is always fresh and never kept); a value the Worker already holds is kept. The build runs with the checkout's local settings files moved aside, and a `dist/` holding a `.dev.vars*`, `.env*` or `*.env` file is refused by name before any provider request. A still-missing secret stops the run before any write with a message that names it, unless its declaration says `"optional": true`: then the deploy binds nothing for it and reports it as not set, and `--set-secret` adds it later.
- **Hosted owner.** After deploy and health pass, rer claims the setup owner on the hosted app: it POSTs the setup token to the seed's standard owner step (`hooks.owner`, by default `/auth/bootstrap`). 303 means claimed; `409 already_initialized` means an owner was already claimed and is kept. Then rer deletes the token secret from the Worker, records the new Worker version in the state file, and lists the token in `retiredSecrets`, so later plans no longer declare it. The build fingerprint still names it, and the recorded claim stays as recorded, so an untouched repeat deploy writes nothing. A Worker that still holds a token rer did not upload in this run (an older deploy) first gets a fresh token through the same recorded secret change. Dependency approvals that need the token run before the claim. A seed with an owner step function, an identity-provider claim, or no declared token secret claims its owner its own way.
- **Several secrets at once.** `rer deploy --set-secret MAIL_API_KEY --set-secret MAIL_FROM` or `rer deploy --set-secret MAIL_API_KEY,MAIL_FROM` (likewise `--unset-secret A,B`) changes all of them in one new Worker version or none: a group of secrets is never half set. Every named secret must be declared and, for `--set-secret`, have its value in the environment or `--env-file`; otherwise rer names each missing one and changes nothing. One secret uses Cloudflare's secret call. Several are one copy of the live version through the Versions API (its own modules, assets and compatibility settings, every other binding inherited), then deployed at 100%: Cloudflare's per-secret calls each make a version, and its settings call can add secrets but not remove them (measured 17 October 2026). The copy carries a marker rer records first, so a copy whose answer was lost is recognised, and one uploaded but not deployed is deployed by the same command run again.
- **Before changing trust.** Keep the current link, mail and deployment record. Verify the actual launcher and live access choice. Skip pairing-only in both ask modes. A trust update there needs a backup and an authorized full deploy of the same link in the same account, preserving the exact choice and access boundary. Otherwise stop. A successful command alone cannot establish owner proof. Check `app.verify_owner` and test the owner’s independent sign-in and main job in a fresh session for each tool.
- **Business pairing without a build.** `rer deploy --pair` takes the five trust settings `app.pair` gives (its `trust_env_file`: `RER_OWNER_CLAIM_ISSUER`, `RER_OWNER_CLAIM_INSTALLATION_ID`, `RER_OWNER_CLAIM_APP_ORIGIN`, `RER_OWNER_CLAIM_PUBLIC_KEYS`, `RER_BUSINESS_TRUST`) from the environment or `--env-file` and binds them as plain variables on the same kind of copy of the live version, as a full deploy binds them; all five are required, `RER_IMPORT_DOOR` given beside them (`on` or `off`) changes on the same version and is otherwise kept, nothing is built or migrated and no job slot is taken. The record notes them in its config's variables, so a later deploy, `rer signin` and an installer update recognise the paired version. A launcher newer than a seed's pinned rer applies it for that pin. Later deploys keep the pairing: a deploy given no pairing lines plans the ones the live Worker holds, also over older lines saved in the checkout, and stops before upload when it cannot read them with certainty. rer keeps the applied lines in `.rer/deploy/<environment>.secrets.env`. A seed's own deploy hook is handed the live pairing, and its deploy fails by name when the new version lacks it. `rer deploy --unpair` takes the pairing off the same way: one copy of the live version without the five settings and without the installer key they brought, and out of that file; the import setting and all data stay. Before it writes anything it makes the reads `rer signin` makes, and stops with `owner-not-claimed`, `owner-signin-unsupported` or `owner-signin-ambiguous` when they show no owner rer can sign in, because an owner who came in only through the Business would be locked out. This check cannot establish durable access. Never combine temporary sign-in and removal. Require a fresh independent sign-in without Business mail or Open and separate owner confirmation. An error can follow removal, so verify what changed. Unpairing ends the agent policy that Business signed, which the tool keeps in its own database (`agent_door_state.envelope`): `owner-cli.mjs end-policy` ([pairing-policy.mjs](pairing-policy.mjs)) clears it under the record's lock, once no Worker of the installation holds a trust setting, and only the row it has just read. The tool's own rules then apply at once and its owner's agents keep working. What waited on that Business's authority closes; the tool's own policy, its Pause, agent keys made in it, requests of those agents, the company settings the Business sent and all records stay. The same command finishes a run that stopped in between, and does this for a tool whose trust was already gone. The preflight matches the file’s issuer, installation ID and app origin across both trusts and against any readable owner-claim bindings on the selected deployment. It checks the declared public origin, falling back to the recorded deployment origin. For a first pairing or a legacy secret-only ID, confirm the new installation ID in Business. A key rotation for the same identity can proceed, and applying the pairing the Worker already holds makes no new version.
- **The proof secret of a pairing.** A company that keeps its Cloudflare key to itself gets a sixth line from `app.pair`, `RER_OWNER_PROOF_SECRET`: 32 random bytes the tool proves its answer to the Business with (`modules/owner-claim/owner-proof.mjs`). It goes with the five as one unit, but as a Worker secret, on the same copy or upload ([pairing-proof.mjs](pairing-proof.mjs)): `--pair` and a deploy given the lines bind it, every other deploy and `--put-back` keep it, a pairing whose file has no such line takes it off, and so do `--unpair` and the next deploy after the trust was deleted in Cloudflare. A plain deploy given the five without it, while the Worker holds it, stops before upload as it does for any line left out. Cloudflare gives back only a secret's name, so the deployment record keeps a one-way mark of the value (`ownerProof`): the same line given again makes no new version. The value is in no record, receipt, saved file, log, build or hook. A checkout whose tool was removed and is deployed again pairs from the five saved lines without it; run `--pair` with the `trust_env_file` again. A seed's own deploy hook is not given it: rer binds it after the hook with the same step as `--pair`, where the hook names its kit record.
- **Moving a tool to another Business.** A tool holds one Business: the Worker's trust and the binding the tool stored in its own D1 (`modules/business-settings`, the agent door's policy). `rer deploy --pair` with another Business's lines changes nothing at first: it names the pairing the tool holds, what of it ends, what stays, and the command that agrees, `--pair --end-business INSTALLATION_ID` (several, separated by commas, when an earlier move was broken off). An ID that is not the one held is no agreement, so an old command cannot move the tool back. A new pairing that names an owner must name the tool's; one that names none is held to the tool's own active owners when its settings arrive. A run under a Business grant (`rer business run --grant`) gets the same answer, read with the grant's own access, but cannot end a pairing, also with `--end-business`: it changes nothing and says that the tool's owner runs that command with their own Cloudflare access. The version that trusts the new pairing goes live first, so the old Business is refused from then on; then one D1 transaction ends its settings, team roster, logo, policy, waiting requests, lasting yeses, unaccepted invitations and the sessions it opened (`pairing-move.mjs`). Records, history, accounts, the tool's own settings and policy, and agent keys made in the tool or by its deploy stay. A run broken off in between leaves a tool that accepts neither Business; the same command finishes it, and a full deploy through this kit says so and names it (a seed's own deploy hook does not look). The command says the pairing is complete only once the tool has stored settings the new Business signed; until then its JSON result has `"complete": false`.
- **Public setting transport.** A name explicitly listed in `publicSettings`, with a string default in `vars` and an optional `secrets` entry, uses that entry only as override transport. Its public default is bound when the override is absent; `--unset-secret` restores it through the existing version-copy path, even for one setting. The matching Wrangler default remains public for managed-spec generation. Credential bindings, credential aliases and credential-shaped defaults cannot opt in. See [the declaration and commands](../../cli/README.md).
- **The Business may ask, not enter.** `rer deploy --business ask|ask-with-words|enter` (`business-access.mjs`) moves the five trust settings into the one variable `RER_BUSINESS_ASK`, or back, on the same kind of copy of the live version, and takes the installer key off. The same copy sets the choice as the secret `RER_BUSINESS_ACCESS`, which an older rer keeps where it drops the variable. `RER_OWNER_PROOF_SECRET` stays as it is; only `--unpair` takes it off. Only [`business-access`](../business-access/README.md) reads that variable, so the tool runs as one without a Business. Before it writes anything it checks that the live version knows the setting (`rer_business_access` in `/.well-known/oauth-protected-resource`), that no customer mail runs through Run Edit Run (`RER_MAILBOX_ID`), and that the owner can sign in without its relay: with their own mail provider, or with a password, which a tool that has them shows in the view `rer_owner_passwords(operator_id)`. A tool with a `publicWorker` is refused. Later deploys keep the setting: pairing lines for the same link renew what it holds, lines for another one are refused, and so is `--pair`. A run that was cut off is finished by the same command. What was given out before ends when the version that served until then let the Business enter; the record says so (`endsBusinessAccess`) until it is done, so a run cut off at any point still does it. rer then asks the tool once, so that its start has done all of it before rer says so, and prints what the tool says else ended: `rer_business_access_ends` beside `rer_business_access`, which a tool sets as `businessAccessEnds` in the agent door's options. The same command again, or a change between the two ways of asking, keeps the time of the first choice and ends nothing. `--unpair` takes it off with the link.
- **Where `--unpair` takes another step.** It changes the app's Worker only. A tool with a `publicWorker` ends in three commands: `--unpair` takes the pairing off the app, keeps the stored policy and exits 4, because the page Worker still trusts the Business; a plain `rer deploy` takes it off the page Worker; `--unpair` once more ends the policy. A seed whose deploy hook uploads by itself and names no kit record (`state`) leaves rer without the tool's database and its deployment: `--unpair` is refused and changes nothing. End that pairing by deleting the five settings in Cloudflare, on every Worker of the tool, and clear `agent_door_state.envelope` there once none of its Workers trusts a Business. A hook that deploys through the kit and returns its `state` is finished like any other tool.
- **Form bot check.** A seed whose public form checks visitors with Cloudflare Turnstile declares `"turnstile": {"siteKey": "TURNSTILE_SITE_KEY", "secret": "TURNSTILE_SECRET"}` beside two of its declared secrets. After deploy, health and the owner claim, rer makes sure the Worker holds both: with the deploy's own token it finds or makes a widget named after the Worker for the Worker's own host names (its address and the `originVar` origin) and sets both keys as one Worker version (the token needs the account permission `Turnstile: Edit`, which the plan's permission list names); under `rer business run --grant` it asks the Business's `turnstile.widget` tool, which writes the secret to the Worker with one secret call that rer records as its own pending change and adopts, then rer sets the site key it answered. A Worker holding both keys is left alone, so keys a person supplies are kept. When the widget cannot be made the deploy stands and one line names the one missing thing (the permission, or the Business's refusal in its own words); the widget's secret is never printed or written outside the Worker.
- **Secret changes.** `rer deploy --set-secret NAME` (value from the environment or `--env-file`, under the declaration's environment name), `--unset-secret NAME` and `--rotate-secret NAME[,NAME]` (a fresh value for a secret rer generates, kept in `.rer/deploy/<environment>.secrets.env` once set) change declared secrets of the recorded Worker without a build. Before writing, rer records the starting version and the exact live names of all other secrets, never their values. Accepted or ambiguous writes retain that intent until readback confirms the change; explicit refusals clear it. An ambiguous failure, or a later command's preflight, can clear an unapplied intent only when the live deployment still matches the receipt and the newest listed version matches it too. A surviving intent blocks further mutations until consistency returns; retry the same command then. Recovery requires the recorded immediate successor (or the recorded confirming rotation's successor), the receipt's script etag and fingerprint, the intended binding's presence, and an unchanged set of other secret names. Ambiguous rotations require a confirming PUT before reporting success. Older intents without names may recover only from the exact starting version's historical bindings, with its id, etag and fingerprint verified; unavailable or malformed historical bindings refuse adoption. Each historical binding must have an exact provider type supported by this kit; unrecognized types cannot prove that a name was not a secret. Added, removed or renamed other secrets refuse deploy and removal before writes. Values remain opaque: these checks cannot distinguish an otherwise identical outside change to the pending binding.
- **Installation key custody.** The setup manifest generates `INSTALLATION_KEY` independently of `SESSION_SECRET`. Hosted deployment keeps it in the same private, Git-ignored `.rer/deploy/<environment>.secrets.env`, before its first upload; `INSTALLATION_KEY_PREVIOUS` is optional and never generated by setup. In the deploying checkout, `rer deploy --rotate-secret INSTALLATION_KEY` first saves a new/current and old/previous pair there, publishes both bindings in one Worker version, then reseals every dependency-key row through the recorded D1 database and verifies that every row opens with the current key. Only then does it remove the previous Worker binding. Routine rotation uses only the current/previous pair; older retired keys require explicit reopen. By default, every retired key remains in the same private file as `SESSION_SECRET`, in `INSTALLATION_KEY_RETIRED=<kid>:<value>[,<kid>:<value>...]`; retired keys never enter routine Worker bindings or archives. Resealing uses the [D1 transactional batch API](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/). Worker receipt and D1 identity checks precede database access. Any failure retains both saved values; rerun the same rotation command to resume with that exact pair. A D1 backup or Time Travel restore older than a rotation needs the corresponding retired key: `rer deploy --reopen-installation-key KID` publishes current plus only that retired key as previous, reseals and verifies every row through the same recorded D1, then removes the previous binding while retaining all retired custody. CLI-side reopen rekey uses every validated retired key in private custody to open mixed mid-rotation snapshots; only the selected pair is published to the Worker. Before opening rows, rekey reports the D1 `key_ids` tail and custody availability for every history ID. A whole pre-rotation restore with an unavailable tail reports `installation_key_unavailable`; a known row ID without its key reports `installation_key_version_unknown` only after the tail custody check succeeds. Failures retain the reopen marker and exact pair; repeat that command to finish. If the selected retired key is missing, reopen refuses with `installation_key_unavailable` before provider writes. If another required key is missing, the binding update and earlier reseal pages can already have committed. Recover that key in the private custody file and repeat the same reopen command. Back up private custody securely for as long as older database recovery points exist. Retain each retired key until no D1 Time Travel recovery point or exported backup predates the completed rotation that retired it or otherwise needs that key. After any rotation or reopen has finished, edit `.rer/deploy/<environment>.secrets.env` and remove only its `<kid>:<value>` entry from `INSTALLATION_KEY_RETIRED`, keeping valid comma separators; remove the assignment if no entries remain. Preserve the current key, all other entries and the file's owned 0600 permissions. There is no per-key removal command; reopening a removed ID refuses before provider writes unless its custody is restored. Base before #367 cannot open sealed keys; roll forward to sealing-capable code. The CLI has neither a Base-version capability receipt nor a code rollback operation, so out-of-band provider rollbacks cannot be checked here; current Base rejects sealed envelopes passed to plaintext signing with `installation_key_sealed_rollback`. Other deployment changes wait for completion. Manual installation-key set/unset, a conflicting supplied current key and a supplied previous key are refused. Without the current private key, restore custody from the deploying checkout before rotating. Neither keys nor database ciphertext appear in output.
- **Removal.** `rer deploy --remove` deletes what the state file says rer created for this environment: the Worker (schedules first; its Durable Objects go with it) and each D1, R2, KV and queue that is still the one rer created, after checking all of them before the first delete. A replaced or uncertain resource refuses the whole removal, except a D1 or KV whose create answer was lost: under this environment's derived name it is deleted once confirmed empty (a D1 with no tables, a KV namespace with no keys); one holding data is refused as `uncertain-resource-not-empty`, and an uncertain queue, whose backlog rer cannot read, as `uncertain-resource-unverifiable` (delete it by hand if it is the empty one from the interrupted run).

  R2 removal requires a saved `created` identity (the bucket's creation date). Pending buckets or buckets missing that identity are refused as `uncertain-resource-create`, and same-named replacements as `owned-resource-replaced`, even if empty. For a nonempty bucket, removal starts or resumes a Cloudflare job that empties the bucket. It checks the bucket identity immediately before starting a job and again before deleting the empty bucket. The command waits up to ten minutes per bucket. Running the same command again can resume a job that is still active. Serialize bucket writes, deletion and recreation with removal so the job can finish and the name continues to identify the same bucket. [Cloudflare R2 bucket jobs](https://developers.cloudflare.com/api/resources/r2/subresources/buckets/subresources/jobs/)

  An environment can hold further Workers recorded apart from the app's, by a seed's own uploader: each ownership record `.rer/deploy/<environment>.<label>.json` (Lamp's page Worker: `<environment>.page.json`). They are removed first, since they bind the app's Durable Objects, queue and bucket, and one that cannot be removed keeps the app and its data. A record that is not the same account, project and environment refuses.

  An R2 bucket is emptied by its bulk-purge job; where the credential is refused that (403, as under a managed hosting grant), its objects are listed and deleted one at a time.

  Removal reads back that no recorded resource remains before deleting the state file. On partial failure, the state file retains the remaining resources so a later `--remove` can finish. Resources rer did not create are never touched.

  `--remove --dry-run` (owner CLI `remove --dry-run`, `removalPlan`) lists the same Workers and resources and writes nothing, the record included: each database with its size, each bucket with its file count (it stops counting at 10,000), and whether a resource is already gone or is one that removal would refuse. Without credentials it lists the record alone, with `providerChecked: false`.

  The kit deletes; `rer deploy --remove` saves first. It passes `main` a `beforeRemove({plan, api})`, which runs before the first delete: it exports each D1 that holds rows to `exports/`, reads the file back and compares every table's rows with the live database, and throws, so nothing is deleted, when a database cannot be copied or a bucket holds files, unless `--yes` is given. The owner CLI's own `remove` copies nothing.

- **Owner sign-in without mail.** `rer signin [--environment NAME] [--env-file FILE]` (owner CLI `signin`) needs only the owner's own login on this computer, or `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (with D1 edit). It refuses unless the state file holds a completed deploy and the live Worker is the one it recorded. It finds the one recorded D1 that holds `oa_owner_signins` and writes a single-use grant for the claimed owner there: the token's SHA-256, never the token. It returns the link once, to the terminal only. Verified settings drift is recorded before the link is issued. See operator-auth's "Owner sign-in without mail".
- **Member sign-in for agents.** `rer signin --as operator|EMAIL` (owner CLI `signin` with `signinAs`, `member-signin.mjs`) takes the same checks under the record's lock, then, in the one recorded D1 holding operator-auth's `oa_tokens`, writes an ordinary single-use email-link token (`kind 'magic'`, 15 minutes, `/app`) for an active member, never an owner. The digest is keyed with the session secret this checkout kept for the environment, so a Worker released before this door redeems it at its own `/auth/confirm`. `operator` is a member account rer adds on first use at `operator@rer.invalid`. rer reads the Worker's confirmation page (a GET never consumes the link) and withdraws the token when that page refuses it. It then says which it was: the app did not answer, the person changed meanwhile, the kept session secret is not the live one, or the app's own sign-in rules (an allow list) leave the address out. A person's role is never the reason; an Admin gets a link like any member. To tell the last two apart it writes one step-up proof for a session that does not exist, reads its page and deletes it. A member session never meets the owner's first run, so `/setup` stays the owner's. A seed with its own accounts keys its own links, so rer cannot write one there: such a seed offers a member door instead, an `oa_member_signins` table (`id`, `token_hash` = hex SHA-256 of `member-signin\0TOKEN`, `email`, `created_at`, `expires_at`, `consumed_at`, times in ms) and `/auth/member-signin`, whose GET shows a confirmation without writing (rer reads it the same way, and deletes the grant when refused) and whose POST signs that active member, never an owner, in to `/app` once, adding `operator@rer.invalid` as a member on its first link. When the seed projects its people as `oa_operators`, rer refuses an unclaimed deployment, an owner, an unknown or inactive person before writing. Slate is the first such seed.

### Going back

`rer deploy --put-back VERSION_ID` serves the version recorded before the current one again. It changes the code that serves and nothing else: the database, the migration ledger, stores, queues and their messages, schedules and the ownership record's identities stay. All checks below are reads, and each refusal leaves the serving Worker and the record as they were.

**Newer migrations stay applied.** The live ledger must hold exactly the serving version's migrations, with their recorded hashes, on the same database, and every migration of the earlier version must be among them unchanged. Each one the earlier version does not know must be proven to work with it, in one of two ways:

- *By what it does.* It only creates tables (a foreign key must release its parent with `ON DELETE CASCADE` or `SET NULL`), inserts rows into those new tables, adds indexes that are neither unique nor partial nor on an expression, or adds columns with no `CHECK` and no generated value. For added columns rer also reads the earlier version's own modules from Cloudflare and refuses if they insert into that table by column count.
- *By review of its exact bytes.* A release lists the file in `migrations/put-back.json`: `{"version": 1, "keeps": [{"migration": "0002_later.sql", "sha256": "…", "reason": "Why the earlier Worker works with it", "reviewed": true}]}`. Add an entry only after running the earlier built Worker on a database that has the migration. Triggers, updates of existing rows, unique indexes, renames and drops always need this.

Files added to an owner migration ledger are refused, because its rows hold no hash. rer applies no down migration and edits no ledger row. A full `rer deploy` of the earlier checkout stays refused after a put-back: go forward with a later release, or revert the code in a new commit that keeps the migration files.

**An added Business grant is left behind.** `RER_BUSINESS_GRANT` names the grant a deployment ran under. When it is the only binding the newer version added, the earlier version serves without it, as it did before, and the next full deploy binds it again. The put-back itself still runs under a grant. Any other added, removed or replaced secret is refused.

**A version activated in Cloudflare itself.** If the earlier recorded version already serves because someone activated it there, run the same `--put-back` command. rer makes all the checks above, confirms that nothing but that version was deployed since the recorded deployment, detaches added Queue consumers as usual and records the new deployment ID. It does not deploy again. Do not edit the record or restore an older copy of it, and run no other rer change first.

**When Cloudflare refuses.** Cloudflare can refuse to activate a version whose secrets differ from the serving one's (code 10220). rer never forces it: the newer version keeps serving and nothing is left pending. When the answer is lost instead, run the same command again. It reads which version serves and records it, or activates it once.

### If the state file is lost

A fresh clone or CI runner has no `.rer/` directory, so the kit can no longer tell its own resources from anyone else's and refuses every later deploy as `resource-name-collision`. It is correct to refuse: the kit never adopts what it cannot prove it created. To recover, do one of these.

- Restore the state file from a backup (the file is plain JSON; keep a copy outside the checkout, or in secret storage, after each deploy). Put it at the same `--state` path.
- Or, after confirming ownership, delete all kit-created resources for this project and environment (Worker, D1 databases, R2 buckets, KV namespaces and Queues) in the Cloudflare dashboard, then re-run. Delete only empty or disposable resources; back up any needed data first, including Durable Object data attached to the Worker. The kit creates them again and writes a new state file. A refusal names only the first collision: deleting that name alone may reveal the next one. Do not delete a foreign resource just because its name appears in a refusal.
- Or deploy a new `--environment`. The old resources stay as they are.

Do not deploy from CI unless the state file persists there.

### workers.dev subdomain

The origin is `https://<worker>.<subdomain>.workers.dev`, so the account needs a workers.dev subdomain, and a new account has none. `rer deploy` settles that before it builds or creates anything ([account-name.mjs](account-name.mjs)):

- At a terminal it proposes a name (the company's, else one with the account's mark) and asks.
- Elsewhere it stops with `workers_subdomain_missing`, exit 3, and prints the command that registers one and deploys: `rer deploy --workers-dev-name NAME`. With `--json` the command is in `nextSteps`.
- An account that has a name keeps it, whatever name was asked for: Cloudflare's `PUT /accounts/<account id>/workers/subdomain` would move every address in the account. rer reads the account right before the write, settles a lost answer by reading, and says which name the account has.
- A name another account has is refused by Cloudflare; rer says so and proposes another.

The kit itself never registers a name. Called directly on such an account it stops at its first request with `workers-subdomain-missing`.

### API token scopes

Create an account-scoped API token for the one account, with these account permissions:

| Permission | Used for |
|---|---|
| Workers Scripts: Edit | Worker upload, settings, versions and deployments, secret names, Cron schedules, workers.dev subdomain, static asset upload, Durable Object namespace listing |
| D1: Edit | List, create and read databases; run migrations and their ledger queries |
| Workers R2 Storage: Edit | List, create and read buckets (only when R2 is declared) |
| Workers KV Storage: Edit | List, create and read namespaces (only when KV is declared) |
| Queues: Edit | List, create and read queues; reconcile Worker consumers (only when Queues are declared) |

When a token lacks a permission, the CLI prints which one instead of only a status code: `token-scope-missing-workers`, `token-scope-missing-d1`, `token-scope-missing-r2`, `token-scope-missing-kv` or `token-scope-missing-queues`, named after the row above. The code is given for HTTP 401 and 403, so an invalid token reports the first scope the kit tried. An account at its Worker limit also answers 403 (10037), and so does one with R2 switched off (10042); Queues names a used-up free limit with 10253; those refusals keep Cloudflare's own code and message, and `rer deploy` says what the account's owner has to turn on. When Cloudflare says that the account is on Workers Free, a deploy says before it creates or uploads anything what that plan holds a tool to, and goes on; when Cloudflare does not say, neither does rer (`worker-limits.mjs`). A refusal by the Business that lends the hosting account keeps the Business's reason and code. Edit permission can only be proved by writing, so there is no read-only preflight: a token that can list but not create fails at the first create, and anything the kit already created is kept in the state file and reused on the next run. No zone, user or membership permission is needed. These scopes follow Cloudflare's documented permissions for each endpoint the kit calls; tests use a fake Cloudflare API, so a fresh-account run is still the hosted proof.

### Adoption by seeds

A seed carries a copy of `modules/deploy-kit/` from a Base pin. Refresh the copy, write a `deploy.json` from the plan the seed already builds, and point `deploy`, and the hosting step of `setup`, at `owner-cli.mjs`. Keep any throwaway controller only for proofs. In `deploy.json` declare:

- the bindings the app uses (`DB`, `FILES`, `JOBS` and so on), with each queue's consumer and dead-letter queue and each SQLite Durable Object class;
- the secrets the app reads, such as its session secret and the mail provider's key. A secret item may add `verifyStandIn`, the hosted-valid value `rer verify`'s hosted check binds in its place (`{"binding": "MAIL_PROVIDER", "environment": "MAIL_PROVIDER", "verifyStandIn": "resend"}`); the kit validates it (a non-empty string), leaves it out of the plan and its fingerprint, and never sends it or makes it a secret value. A required secret item may add `default`, a public neutral value (`"default": "[]"`) the kit writes as the Worker secret when the Worker holds none and the inputs supply none, naming it in one line, instead of stopping the deploy; it is never combined with `optional`;
- any Cron schedule and the public setup fields the app takes in `vars`;
- `originVar`, the variable that holds the app's public origin (for example `APP_ORIGIN`).

A seed whose setup provisions nothing declares the same bindings and deploys through its own `deploy` verb. Resource names change from `rer-seedproof-*` or a chosen prefix to `<project>-<environment>-*`. The kit refuses rather than adopts an earlier installation's resources.

### Native uploaders

A seed that uploads its Worker with its own tool (Lamp's Wrangler run) keeps the same ownership record and gets the same pending-upload reconciliation through `native-upload.mjs` (package export `@runeditrun/rer/modules/deploy-kit/native-upload`):

- `nativeWorkerCheck({api, target, statePath, commands})` checks the recorded Worker before setup provisions anything. A Worker whose upload answer was lost is adopted when its live version carries the recorded fingerprint binding `RER_DEPLOY_FINGERPRINT` and the version message `rer-deploy:<fingerprint>`.
- `nativeUpload({api, target, statePath, fingerprint, receipt, upload, commands})` records the fingerprint, runs `upload` (which must set both marks, for example `wrangler deploy --var RER_DEPLOY_FINGERPRINT:<fp> --message rer-deploy:<fp>`), reads the live version back and writes the receipt. When the tool fails after the Worker upload landed (a queue or trigger step), the upload stays recorded as this deployment's own, and the error says so. Running the same deploy again adopts that exact upload and repeats the remaining steps.
  A callback that returns its Worker PUT response gives rer the exact version ID for the upload readback wait.
- `ownerRemove` (package export `@runeditrun/rer/modules/deploy-kit/owner-remove`) proves and removes the same pending upload. Its R2 purge is the provider's resumable bulk job, or object by object where that is refused. `expectedResources` names the adapter's own resource names: a present resource missing from the record refuses (`unrecorded-resource`). `onProgress` receives a line per step. Call it once per Worker target, in the adapter's order (a public Worker that refers to the app Worker first). Skip a target whose record owns nothing once its Worker reads absent.
- `ownershipMessage(error, {deploy, remove})` turns an ownership refusal into operator text that names the next command. A Worker without both marks, or one deployed by someone else, is still refused.

### Run site (`rer deploy --site`)

A seed's run site (`run-<seed>.com`: its marketing homepage, `/run` and docs, written by `rer build --site`) deploys to the owner's account as a **Base-generated site Worker** (`site.mjs`). The seed declares only the apex domain, beside `deploy.json`, in the file its `commandAdapter` `site.declaration` names (Base's seeds: `deploy-site.json`):

```json
{ "version": 1, "domain": "run-cradle.com" }
```

The domain is an apex hostname: no scheme, path, port, upper case or `www.`. The plan (`sitePlan`) names:

- the Worker `<project>-<environment>--site`. Owner Worker names never contain `--`, so it can never be the installed app's Worker (`<project>-<environment>`), and a site deploy never reads or writes the app Worker or any of its resources;
- by default its one module, `site-worker.mjs` (`SITE_WORKER`): fixed content Base generates, with no seed code. Its only binding is the assets (`ASSETS`), it runs first on every request (`run_worker_first`), and it has no secrets, no schedules and workers.dev off. A request to `www.<domain>` gets a 301 to `https://<domain>` with path and query kept; every other request is answered from the assets exactly as an assets-only Worker would answer it: the `rer build --site` folder with `html_handling: auto-trailing-slash` (`/run` serves `run.html`) and `not_found_handling: 404-page`;
- the apex as a Workers Custom Domain, and `www.<domain>` as a second Custom Domain on the same Worker, so the www host has DNS and a certificate and its requests reach the Worker's redirect.

No zone ruleset is read or written. Every request now invokes the Worker: one page view costs one Worker request for the page and one per same-origin file it loads (the default seed's run site: at most 7 per uncached page view).

`rer deploy --site --dry-run` builds the site and prints that plan (`--json`: a `site` event and a result with `dryRun: true`, `deployed: false` and the same `site` object) with local build outputs but no provider request or remote write, even with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set. Without `--dry-run` it needs both inputs. Ownership is read from the provider alone, so a deploy from a fresh checkout (a CI runner with no `.rer/`) recognises the site it deployed before:

- the Worker is the kit's when its latest deployment serves, at 100%, the Worker's newest version, and that version's message annotation is the kit's `rer-site:<fingerprint>` (every site upload sets it);
- a Custom Domain is the kit's when its service is the kit's Worker.

A read-only preflight reads the zone (it must be in this account, else `site-zone-missing`), the Worker and the zone's Custom Domains, and refuses before any write: `resource-name-collision` for a Worker of the name whose live version the kit did not upload, or for a hostname attached to another service (or to a Worker that is not the kit's); `owned-resource-replaced` for a kit Worker whose latest deployment is not the kit's upload (a dashboard rollback or a split deployment). It then uploads the assets and the site Worker, checks that the new version is live, turns workers.dev off, attaches each missing hostname, and reads the Worker and both domains back. Both post-upload Worker checks share a 90-second upload window: missing visibility or the exact preflight version waits with backoff until the upload response's version serves alone as newest with its expected fingerprint. A foreign version, changed fingerprint or split deployment refuses immediately. A timeout names the last serving/newest versions and fingerprint. A repeat attaches nothing new. `.rer/deploy/site-<environment>.json` receives a receipt for the person; it is never read. Provider propagation cases are tested against the fake Cloudflare API in `tests/site-provider.mjs`, where every zone ruleset path answers 403.

Site deploy retries only `provider-partial-list` and `provider-pagination-changed`
from read-only list collection: three total attempts, with 20 seconds between
failed reads. Each attempt discards the incomplete snapshot and restarts at page
one, retaining the original filters; pages from different attempts are never
combined. This covers zone, Custom Domain and Worker version/deployment lists,
including post-upload readback. It never retries the whole deploy or replays a
write. Other refusals stop immediately; persistent inconsistency keeps the final
original refusal and its GET diagnostic. Cancellation stops the wait and prevents
the next read. Owner-mode and teardown settling defaults are unchanged.

A seed can opt into docs search through its command adapter's `site.runtime`:

```ts
runtime: {
  type: 'docs-search', module: 'docs-search', bindings: ['ASSETS', 'AI'],
  endpoint: '/docs/search', corpus: '.rer/docs-search/corpus.json',
}
```

This selects Base's docs-search implementation rather than seed JavaScript.
The site Worker adds the query endpoint and the Workers AI binding; its asset
handling, www redirect, ownership checks and Custom Domains stay the same.
No application binding, seed-defined ownership annotation or separate Wrangler
configuration/deployment is accepted. The domain declaration is unchanged.
Without `site.runtime`, the assets-only path is unchanged.

The renderer produces `pages`, `assets` and
`searchPages: [{ href, searchSections: [{ anchor, titlePath, text }] }]` from one
`sitePages` call and writes the latter to the declared staging corpus. Build and
dry run make no provider or embedding requests. Their plan reports runtime type,
module, bindings, endpoint, model, pooling, `corpusHash`, module digest and the
deployment fingerprint; it does not claim vectors exist.

Only real deployment prepares vectors. It uses the corpus parent as its local
preparation/cache directory and always reads the previous published index from
`https://<site domain>/docs-search-vectors.json`. Model
`@cf/baai/bge-base-en-v1.5`, pooling `cls` and 768 dimensions are fixed by the
Base module. Vectors are reused by model, pooling and chunk hash with valid
matching dimensions. A previous-index 404 permits a first index; other fetch,
parse or embedding errors stop before any site publication. The same render's
assets, completed vector index and query module are then uploaded together in
one site deployment. There is no second render or separate search deployment.

The UI source is copied from `modules/site/docs-search` under the seed's chosen
source path, with `site.clients.docsSearch` naming its `client.ts`. The seed
renders `SearchField`, imports `search.css`, loads the emitted island module and
provides `--ink`, `--ink-soft`, `--rule` and `--paper`. The rendered page layout
and copy stay seed-owned. Local builds have no prepared semantic search service.

For CI, the `run-site` environment supplies `CLOUDFLARE_ACCOUNT_ID` from
`vars.CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` from
`secrets.CLOUDFLARE_API_TOKEN`. After a frozen install, run the checkout's pinned
`pnpm exec rer deploy --site`. The guarded template is `export/run-site.yml`.

The token needs, beyond the owner-account permissions above:

| Permission | Scope | Used for |
| --- | --- | --- |
| Workers Scripts: Edit | the account | the site Worker upload, its assets, versions and deployments, workers.dev, and Workers Custom Domains (`/workers/domains`) |
| Workers AI: Read/Edit | the account, docs-search sites only | preparing embeddings and the runtime AI binding |
| Zone: Read | the run site zones | finding the zone by name |
| Workers Routes: Edit | the run site zones | Workers Custom Domains, which also create their DNS records and certificates |

No Single Redirect (dynamic redirect ruleset) permission is needed. Base's references declare reserved `.example` domains (`run-default-seed.example`, `run-<edition>.example` for a new foundation), so a real deploy of either stops at `site-zone-missing`.

## Migration safety

Failed D1 imports carry `d1Import` on the error and in both `rer deploy --json`
failure events: `step` (`init`, `upload`, `ingest`, or `poll`), HTTP `status`
(null for transport failures), provider `errors`, and a redacted `body` excerpt
of at most 2 KiB of UTF-8. Transport failures also keep `causeCode`. The upload
refusal code remains `d1-import-upload-failed`. Credentials and signed URLs are
removed before excerpts are bounded; HTTP refusals are not retried.

SQL files have ordered unique names and SHA-256 identities. `d1_migrations` holds controller history with ordered IDs, names, timestamps, SHA-256 hashes and states. Native archives already exclude this installation table. Standard Wrangler name-only inserts remain possible, but their missing hashes/states block subsequent Base deployment pending reviewed adoption. Every applied entry must name a migration in the desired set, once, with its unchanged bytes (or bytes a reviewed rewrite replaced); entries may skip migrations, because a release can add migrations that sort below ones an install already applied. The desired set's unapplied migrations then run in name order, as Wrangler applies them, and a ledger that holds an entry the build lacks, changed bytes or an unconfirmed claim is refused. Deploy submits pending files in order through the [D1 SQL import API](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/import/). Each batch contains whole files, including trigger bodies, with a unique applied ledger row for each file in the same transaction. A lost response can be reconciled from those rows. After D1 confirms a rollback, rer subdivides the batch in order to retain the successful prefix and identify the failing file. SQL that relies on transaction boundaries, including deferred constraints, and outstanding claims use individual imports. On an upgrade, one such pending file puts every pending file in its own import. A first install (an empty ledger) gives only the file that calls `changes()`, `total_changes()` or `last_insert_rowid()`, or declares a `DEFERRABLE` constraint, its own import; once the schema it installed holds such SQL, the files after it use individual imports too. A single-file import makes an `applying` claim before submitting its SQL and completion marker. Uploads use bounded HTTPS R2 destinations, without account credentials; polling is bounded and signed URLs are never diagnostic output. A failed import keeps Cloudflare's own codes and messages on the error (`providerRefusal`, which `rer deploy` prints, with credentials and URLs removed and each message cut to 300 characters) and names the migration it was running.

When the import provably ran none of the SQL, `rer deploy` (which migrates under its deploy lock) removes the claim it made itself, at once, and the failure says `Run <rer deploy command> again; do not edit d1_migrations.` Two answers prove it: D1 asked for the file (the import's init answered with an upload URL) and the upload or anything else failed before ingest was sent, so D1 never ran any of it; or D1 answered the import with `status: error`, its own report that it rolled the whole file back. A claim the run did not make (one it retried) stays, because an attempt rer cannot see may hold it. Any other import that did not complete leaves its `applying` claim. The next deploy of the same migration bytes runs it again only when it proves none of it applied (`migration-retry.mjs`): the import is atomic, so the migration's effects that would make a second run fail (a CREATE without IF NOT EXISTS, ADD COLUMN, RENAME) and that last to the end of the file must all be absent. Then no attempt committed, and one that commits late makes the re-run fail whole instead of applying twice. A name the file drops or renames away existed before it ran, so a table it rebuilds under the same name, and that table's indexes, are not checked. A migration with no such effect, or with any of them present, stays refused as `uncertain-migration-claim`; the message names the migration and what is present: undo what is present and deploy again, or, for a migration rer cannot check, remove an environment that holds no data yet, or stop and ask its owner. No message asks anyone to edit `d1_migrations`. The kit never re-runs a migration whose effects may be present, rolls back user data, or marks an unknown outcome successful. Any other unconfirmed or changed history is still `changed-or-uncertain-migration-history`. Readback checks every final identity.

A seed that had to rewrite a migration it already released declares the rewrite
in `migrations/rewrites.json`: `{ "version": 1, "rewrites": [{ "migration":
"0019_import_custody.sql", "from": "<released SHA-256>", "to": "<current SHA-256>",
"reason": "...", "reviewed": true }] }`. An applied row holding `from` then counts
as that migration, so an upgrade past it proceeds; the ledger keeps the released
digest it applied. A later migration must converge databases that applied the
released bytes. The record is refused unless `reviewed` is `true`, it names a
migration in the set, and `to` is that migration's current bytes; every other
change to applied history is still refused. Keep the record for as long as any
installation may hold the released digest.

An `applying` claim on `from`, left when D1 rolled back an import of the released
bytes, is retried with the current bytes by `rer deploy`, which runs migrations
inside its `<state file>.lock` (One run at a time), so no other deploy of that
install is running. The same proof as above must hold for the current bytes, and the
completion marker moves the claim to the current digest only as that import
commits. The deploy prints `Migrations: retried <name>: the earlier attempt was
rolled back (D1 <database>).` A caller without that lock keeps the refusal. An
`applying` claim on any other bytes stays `changed-or-uncertain-migration-history`,
and the message names the claimed SHA-256 so the change can be recorded as a reviewed
rewrite from it; `rer deploy` then retries the claim on the proof above.

Completion preserves the original SQL bytes and always starts on a new line.
Comment-only migrations are rejected before any provider request or ledger claim.
The controller adds a separator only when the final non-comment token is not a
semicolon symbol. This avoids an empty D1 statement after trailing comments
without treating quoted semicolons as terminators or changing migration hashes.

A lexical guard rejects standalone transaction/resource control statements (`BEGIN`, `COMMIT`, `END`, `ROLLBACK`, `SAVEPOINT`, `RELEASE`, `ATTACH`, `DETACH`, `VACUUM`) at statement boundaries, including after a trigger. Bare `ROLLBACK` is also refused in conflict clauses and `RAISE`, which can roll back a batch without a standalone control statement. SQLite `CREATE [TEMP|TEMPORARY] TRIGGER` bodies and nested `CASE ... END` expressions are supported; quoted text and comments cannot create statement boundaries. Both ledger names are reserved in bare, double-quoted, backtick and bracket identifiers, including schema-qualified references. [SQLite also accepts single-quoted identifiers](https://www.sqlite.org/lang_keywords.html), so exact controller ledger names are reserved in every token, including data strings, relation names, virtual-table options and introspection arguments. Comments and longer descriptive strings remain allowed. This intentionally conservative policy does not attempt to authorize arbitrary SQLite name grammars. Incomplete quotes, block comments, parentheses, CASE expressions or trigger bodies and NUL bytes fail closed; trigger header expressions must close before BEGIN and body expressions before their statement semicolon. This guard protects controller custody; SQLite still validates application SQL syntax.

The old kit `_rer_deploy_migrations` ledger is moved atomically into `d1_migrations` only after every applied name/hash/state proves an exact desired-history prefix. An ordinary deploy performs this one-time metadata transition even for unchanged code; subsequent redeploys write nothing, and health remains read-only. Existing Wrangler `d1_migrations` records lack content hashes. Automatic adoption would fabricate historical certainty, so those installations require separately reviewed history/hash adoption before this kit proceeds unless their ordered rows exactly match a prefix already attested by the old kit ledger. That transition preserves their IDs and timestamps. The kit can extend its own previous migrations while retaining existing application rows. Local SQLite tests prove failure rollback in the test transport; the provider's actual failure atomicity, retained data, and two-deploy no-mutation behavior remain live proof obligations. An `applying` claim, including one left by a lost remote response, is re-run only on the proof above.

### Owner migration ledgers

A seed may keep SQL beyond its Wrangler `migrations_dir` under a permanent ledger of its own, as Base's `deployment/owner-migrations.mjs` applies it for trusted installs (Wrangler `migrations_table`). The `d1` entry declares it: `{"binding": "DB", "ownerMigrations": [{"directory": "migrations/ext", "ledger": "lamp_ext_migrations"}]}` ([owner-ledgers.mjs](owner-ledgers.mjs)). `directory` is local to the product directory and is not the core directory; `ledger` matches `^[A-Za-z_][A-Za-z0-9_]*$`, is not `d1_migrations`, `_rer_deploy_migrations`, `rer_migrations`, `sqlite_*` or `_cf_*`, and no ledger (case-insensitively) or directory repeats. `packageBuild({..., declaration})` appends each directory's `.sql` files, by name, to `artifact.migrations` as `{binding, ledger, name, sql, sha256}`; `ownerResources` places them on the database as `ownerMigrations: [{ledger, migrations}]` in declared order, and refuses a file whose ledger the approved declaration lacks, so a build never chooses a table. Each list is ordered and checked on its own; rewrites are core-only, and no migration of the database may name one of its ledger tables.

After the core migrations, each ledger's pending files run in name order. A file and its row commit in one D1 import, as `wrangler d1 migrations apply` does: `<sql>` then `INSERT INTO "<ledger>"(name, applied_at) VALUES ('<file>', <stamp>)`. A new ledger is created exactly as Wrangler creates it: `id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL`. A row names a file by its bare file name, so an installation that moves between Base's runner and this deploy keeps one history and never re-applies a file. `<stamp>` is the current time, never before the ledger's own last row, and at least a second after every row of the ledgers applied before it in the same database (the core ledger first), because native archives (`modules/portability/owner-history.mjs`) merge ledgers by `applied_at` and refuse equal timestamps across tables. A ledger in another shape, or a row naming a file the build lacks, is refused before any write (`changed-owner-migration-history`); there are no claims to release. A lost import answer is settled by reading the file's row. Health reads every ledger and refuses pending files. The receipt's `migrations` holds one entry per core list and one per owner ledger (`{binding, ledger, applied, history}`), and deployment inventories key a ledgered file as `<binding>/<ledger>/<name>`.

## Local operations and source templates

`operations/operations.mjs` retains v1 compatibility and supports declarative v2 `loops`. A required disabled loop fails. Enabled mail loops explicitly select `resend`, `sendgrid` or `cloudflare`; the corresponding nonblank key is required (`RESEND_API_KEY`, `SENDGRID_API_KEY`, or `CLOUDFLARE_EMAIL_API_TOKEN` plus `CLOUDFLARE_EMAIL_ACCOUNT_ID`). A conflicting `MAIL_PROVIDER` fails. Optional disabled features pass. No DNS, mail, build, deployment or provider request occurs in these checks. Existing v1 executable adapters remain the existing reviewed local contract; deploy-kit `check()` refuses executable configuration and accepts declarative v2 only. `mailPlan()` consumes the mail module's `mailDoctor(...,live:false)` once that module is integrated; absence is an explicit import error.

`createTemplates({destination,project,sourcePaths,commands,loops})` creates a new directory only, containing `edition.json`, `OPERATIONS.json` v2, **both** operations modules and the complete real edition-authoring tool (its modules and vendored parsers with their licences). Commands/effects and selected paths must describe actual adopter files. Add actual sources, initialize Git and stage them, then call `lockTemplates(root)`: it invokes actual edition-authoring `lock` and `check`, generating real `sources.lock.json` hashes and retaining any recipe-selected origins. Existing destinations and locks are refused. It never invents source hashes or overwrites an owner edition.

## Validation and provenance

```
node --test modules/deploy-kit/tests/*.test.mjs operations/*.test.mjs
```

The tests cover real SQLite prior data, migration order/hash/failure/replay safety, fixture provider uploads and repeated no mutations across D1/R2/Queue/DO/Cron/secrets, wrong/missing mail inputs, transport boundaries/pagination, stale health/version, artifact links/custody, actual authoring lock/check and unchanged v1 regression tests. Owner-account tests use a fake Cloudflare API (`tests/owner-provider.mjs`, which adds KV, foreign resources and injected failures to the same fixture): first create, byte-identical re-run, partial failure and resume, a lost create response, a Worker upload failure, a lost first-upload response, collisions with resources the kit did not create, a Worker or bucket replaced under the same name, a missing workers.dev subdomain, token-scope failures, the state-file lock, and the CLI over a committed seed build. `pnpm verify:deployment` runs every deploy-kit test in Base verify. They are not live receipts. CF throwaway token/account ID and evidence persistence token remain missing until the owner supplies them. Prepare/build's Actions isolation and real default-seed remote health require the parent integration; no Mac provider login or live call was used.

Implementation references read: an earlier public seed release's own deployment scripts, Base `deployment/owner-migrations.mjs`, `operations/` and `edition-authoring/`. The ambient-login/catch-and-continue paths in those examples were not adopted. No private source was copied or merged.

Primary protocol references: [Worker upload](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/), [multipart metadata](https://developers.cloudflare.com/workers/configuration/multipart-upload-metadata/), [asset upload](https://developers.cloudflare.com/workers/static-assets/direct-upload/), [D1 query](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/), [Queue consumers](https://developers.cloudflare.com/api/resources/queues/subresources/consumers/), [R2 pagination](https://developers.cloudflare.com/api/resources/r2/subresources/buckets/methods/list/), [DO namespaces](https://developers.cloudflare.com/api/resources/durable_objects/subresources/namespaces/), [Worker versions](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/versions/methods/get/). Checked 6 October 2026; hosted conformance is not inferred from documentation.

Cron/build repair references: [Cron GET](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/get/), [Cron PUT](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/update/), [Cron replacement behavior](https://developers.cloudflare.com/workers/configuration/cron-triggers/), the published [Vite plugin 1.54.5 source](https://www.npmjs.com/package/@cloudflare/vite-plugin/v/1.54.5) (`src/plugins/output-config.ts`, `src/plugins/additional-modules.ts`) and [Wrangler 4.129.1 source](https://www.npmjs.com/package/wrangler/v/4.129.1) (`src/deployment-bundle/rules.ts`, `find-additional-modules.ts`, `no-bundle-worker.ts`).

## Additional adopter contracts

`packageBuild({root,source,runIdentity,productDirectory})` shares the inert Vite
packer with editions whose product is at repository root (`productDirectory:''`).
The default remains `default-seed`; caller-owned prepare isolation and build
commands still apply. Queue entries may declare `deadLetterQueue` as the name of
another declared queue with no consumer. Both resources are provisioned before
consumer reconciliation; provider `dead_letter_queue` is top-level, never a
numeric setting. Independent health verifies it and repeat refuses drift.

R2 reconciliation selects the explicit shared read-only list strategy
`api.list('/r2/buckets', {field:'buckets', pagination:'r2-bounded'})`.
This strategy is restricted to that exact endpoint and field and requests
`per_page=1000`, the documented maximum. Absent or null `result_info` is terminal
only when the page has fewer than 1000 buckets (including zero). A full page
without metadata fails closed. Present metadata must supply a valid positive
`per_page` no greater than 1000; terminal pages must be shorter than that bound.
Cursors are encoded, validated and checked for cycles. Any supplied count or
total count must agree with returned rows and completion, and totals cannot
change between pages. Request, page, row and response-size budgets still apply.
No metadata is fabricated; only the bounded read retries above apply. Generic `pagination:'cursor'`
retains its existing contract: omitted metadata fails, and its R2 null-metadata
exception accepts only a short page. D1/Queue/DO page pagination is unchanged.
The bounded strategy is covered with local provider fixtures; this change does
not itself establish authenticated provider conformance or deployed acceptance.
Protocol references checked 7 October 2026: [R2 list](https://developers.cloudflare.com/api/resources/r2/subresources/buckets/methods/list/)
and [queue consumer](https://developers.cloudflare.com/api/resources/queues/subresources/consumers/methods/create/).

## First health readiness and evidence

After a changed upload, the activated Worker has one 90-second readiness
budget (`readiness.totalMs`, never above 90000). Provider checks, `/health`,
the built asset and final verification share it. Retries wait 2, 2, 4, 8, then
10 seconds. Near the deadline rer can insert an earlier poll to leave time
for the response and five seconds for readback. If propagation continues,
the original late poll remains eligible. Polls stay at least two seconds
apart and all checks must finish inside the original window. Only transport failures,
404 and 5xx (including Cloudflare 52x) retry, and so does a healthy answer that
names another Worker version (the edge still serving the previous version just
after the upload). A redirect, any other status, a malformed or unhealthy body
and a wrong identity from the uploaded version itself fail at once. The one
built file then requested must answer 200. After an upload, only asset 404
propagation receives repeated polling within the smaller of 60 seconds and the
time remaining in the activation window. Asset 5xx and transport failures receive
at most one replay. A historical, unverified 13 October 2026 observation attributed missing
hashed files to an edge still serving the previous build; no independent receipt
is retained here.
Each request is capped by both the 30-second request limit and the remaining
budget, and no request starts at the deadline. A matching health answer still
requires the final settings, bindings, sole serving deployment, version, etag
and any service grants to match. The serving version must confirm the public
variables, including source and fingerprint. Final inspection compares secret
names and types across settings, version and the secret list against the
build's resolved inputs. It cannot confirm secret values. An incomplete check fails even if activation
was recorded. Preserve the record and run the same deploy again from the same commit: it
reads the live Worker first, uploads nothing when the recorded upload is live
and repeats the checks.
If saving an owner receipt fails, the pending upload and any earlier receipt
remain on disk. An ordinary deploy can also repair missing schedules without
a Worker upload. If verification fails after either write, compare the full
live schedule set with the declaration, then check Worker settings, bindings,
deployment identity and health in the same account and environment. The same
command does this and repairs missing schedules. A lost
response leaves the write uncertain unless readback confirms it. A successful
read showing different schedules is a mismatch. Keep the record, and do
not remove or roll back while verification is incomplete. A newer commit can
replace an unfinished upload, but the record then keeps the version from before
that upload as its previous version, so finish the same commit first.
An unreadable deployment record leaves any earlier upload unknown. The CLI
keeps the input refusal and asks for the record to be restored before the
same command is run again.
The first upload of a Worker creates its HTTPS workers.dev name, which can take
from seconds to a few minutes to answer everywhere. Until it does, a request
finds no server or a 404. rer waits up to five minutes for that first answer,
says which address it waits for and its last answer, and repeats both every 30
seconds. The 90-second budget starts at the first other answer, so an
application that answers 5xx is still refused within it. The health command of
the same first deploy waits the same way. So does a later deploy while the
address is still new: when no health check has passed there yet, as after an
interrupted or failed first deploy, and for five minutes after the first one
that did (`addressAnsweredAt` in the state file), because another edge can still
miss the name. At an address that was live before that, a 404 is a failure
within the bounds below.
An unchanged repeat uses the existing library window and does not record first-upload readiness attempts.
The standalone CLI `health` command sends a single request; only an answer from
another Worker version (an edge still converging after a secret change) is asked
again, within 30 seconds. Immediate post-upload readback waits, within the same upload
window, while Cloudflare's read of the just-uploaded version answers 404 (code
10007 or 100146) for the exact version ID returned by that upload. Other version
readback errors fail. It also waits through an
HTTPS workers.dev 404 whose complete body is `error code: 1042`, including after
a changed-source redeploy, within the original upload deadline and the health
command's 30-second bound. This does not grant first-creation setup-token replay
permission to a redeploy. Library `verifyHealth`
retains the existing window, retrying only 404, 503 and network failures for
30 seconds by default.

A custom hook that uses the kit keeps the same verification context after
returning. The final `/health` check of that upload uses the remaining
activation budget; the inspection's reads keep their own limits. A settled secret change, including retirement
of the setup token, can create a new version. The kit tracks that successor
after verifying it and still requires the original build fingerprint.
Finalization of a successor or a native hook without an active upload window
has a separate bounded wait of 90 seconds on workers.dev and three minutes
on custom domains. The wait includes requests and backoff, with each request
capped at 30 seconds. Another version may take time to propagate. Contradictory
identity from the kit's expected version, permanent HTTP errors and malformed
responses fail. An incomplete hook verification gives read-only checks.

The returned receipt carries `health: {ok, versionId, attempts}`. Each attempt is
`{offsetMs, status, cfRay, contentType, errorClass}`: `status` is null for
a transport failure and `errorClass` is null for the passing attempt. The receipt
and owner state keep no response text, since an unhealthy app may echo a secret.
A failed wait throws an error whose message names the class and the last status
(for example `health-http-failed-last-status-503`) and which carries `attempts`
(each with `body`, the first 256 response bytes decoded as UTF-8, for the
caller's redacted diagnostic), `status` and the identity `receipt` (with
`health.ok` false). Provider diagnostics are never
retained; the endpoint must not return credentials. `readiness: {totalMs, clock,
sleep}` selects a smaller bound and deterministic time; `healthOptions.now` and
`healthOptions.sleep` act as `clock` and `sleep` for the same purpose.

`onHealth(receipt)` runs after every attempt and at the end. A controller adopts
`onHealth: receipt => writeHealthReceipt(receiptPath, receipt)`, which atomically
replaces the mode-0600 receipt and refuses any change to its identity; the default
CLI and owner-account state do this. A no-op repeat never rewrites the original receipt.

Owner-account secret changes use the same bounded `waitHealth` after their new
Worker version has settled and been recorded. This includes explicit
`--set-secret`/`--unset-secret` commands, a fresh owner setup token, and the
post-claim retirement performed by standard deploys and custom deploy hooks.
Readiness checks the receipt source SHA, fingerprint and actual new version;
it needs neither build output nor clean source for a secret-only command.
Workers without a public route retain provider-only verification.

A failed readiness check leaves the applied secret change, owner claim and token
retirement recorded. The public command fails with the last HTTP status and the
first bounded, redacted response line. Correct the seed/app configuration and
redeploy; an app that requires an already spent setup token must remove that
runtime requirement, rather than restoring the token or undoing ownership.
The ownership receipt records readiness success/failure for the new version;
untrusted response prefixes are never written into that record.

## Read-only teardown verification

`verifyTeardown` performs no deletes. Explicit owner-account removal deletes
authenticated owned resources and purges owned R2 objects. After a seed has
validated its receipt and removed only its authenticated disposable resources, call
`verifyTeardown({api, plan, receipt})`. The default CLI exposes
`node modules/deploy-kit/cli.mjs verify-teardown` with the same controller inputs.
The target must be the exact receipt Worker with a `rer-seedproof-` prefix or
the default numeric `rer-base-stage-<run-id>` disposable stage name.
Verification reads the complete account Worker, D1, R2, Queue and Durable Object
namespace listings, and lists consumers for every surviving Queue. It rejects
any receipt resource ID/name or any resource/consumer with the disposable
prefix, including a foreign one; it does not authorize deleting those foreign
resources. Errors carry `remaining` with names and identities.

Deleting moves the provider's `total_count` while a listing is in progress. During
this post-delete snapshot only, `provider-pagination-changed` and
`provider-partial-list` discard the entire incomplete snapshot and restart all
listings. The default is four attempts with 250 ms exponential backoff capped at
2 seconds; `maxAttempts` is bounded to 1-8. Each attempt records its number,
offset and error class, and a complete attempt its counts. `onAttempt`, `clock`
and `sleep` are injectable. Exhaustion throws with every attempt; a partial listing
never counts as empty. The returned `listing` is the empty owned-scope view of the
complete snapshot that was read (an empty array for every owned type; foreign rows
are not copied into evidence, and each attempt's `counts` give the account totals).
On failure `error.remaining` names the survivors and `error.listing` holds their rows. Ordinary
`api.list` keeps all its strict pagination assertions. Workers and Queue consumers
use the explicit `pagination:'single'` strategy, restricted to those two
unpaginated endpoints; supplied pagination metadata must confirm completion.

A seed teardown adopts it by keeping every pre-delete receipt, consumer and
ownership check and its exact DELETE requests, and replacing its final
post-delete list-and-assert block with the shared verifier:

```js
import { verifyTeardown } from '../../modules/deploy-kit/index.mjs';
const verification = await verifyTeardown({api, plan, receipt});
return {ok: true, deleted: true, verification};
```

Worker deletion removes its schedules and bindings from the API, but not from
the provider's dispatch: a deleted cron Worker keeps being invoked (failing) until
the account's next scheduler refresh (see Cron above). A teardown that deletes a
Worker calls `deleteWorker({api, worker})`, which PUTs an empty schedule set, reads
the schedules back until the provider reports none (bounded, 60 seconds by default;
a set that does not settle fails with `teardown-schedules-not-cleared` and leaves
the Worker in place) and only then deletes. After a deploy that wrote schedules, the
deploy CLI prints one line: on a first deploy, that the first scheduled run can take
up to about two hours on some accounts; on a later one, that runs can be missed for up
to 15 minutes. The namespace listing
independently checks Durable Object removal. Persist the verification (or the
error's `attempts` and `remaining`) in the seed's teardown evidence. This Base change
modifies no seed repository. Protocol references:
[Worker scripts list](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/list/)
and [Queue consumers list](https://developers.cloudflare.com/api/resources/queues/subresources/consumers/methods/list/).

Named egress service grants may be declared as `services[].grant` alongside
`entrypoint`. The grant carries exact `allowedHosts`, service `sourceSha`,
`fingerprint` and the service receipt's `provider` identity (`versionId`,
`deploymentId`, `etag`). These are controller checks, not upload binding fields.
Before deployment and during health verification, deploy-kit reads the target
Worker's `EGRESS_GRANTS` plain-text binding and verifies the chosen entrypoint,
host grant, source and immutable deployment identity. Missing, duplicate or
widened grants fail closed, as do service/binding/entrypoint/environment drift.
Only the ordinary named service binding is uploaded. This supports service-owned
narrowing where Cloudflare omits service-binding `props` from settings/version
readback. Ordinary `allowedHosts` still maps to `props` and retains strict
readback; missing props are never silently accepted. See the
[egress service guide](https://github.com/runeditrun/base/blob/main/modules/egress-service/README.md).

### List completion and deployment failures

Every Cloudflare list read uses `pagination.mjs`, including reads through
`request` (Worker versions, deployments, secrets and schedules, consumers,
domains, zones, routes and Container applications), account inventories and streaming R2 object pages.
The endpoint's strategy chooses request parameters; the shared reader decides
completion. Missing/null `result_info` on a short requested-limit page is
terminal. Missing/empty cursors and reached `total_pages` are terminal unless
other metadata explicitly advertises unread rows. Continuation cursors and page
counts are followed. Contradictory totals, repeated cursors, malformed metadata,
request limits and a truncated reply with no continuation still refuse.

`provider-incomplete-pagination` identifies a list with insufficient continuation
information, rather than a Cloudflare error code. CLI failures name its GET path;
Cloudflare error codes/messages are printed when the provider supplied them, and
otherwise explicitly identified as unavailable. Resolve the named call's cause
and rerun the printed command with the same account and environment; preserve
the ownership record. Removal detaches all consumers of an owned queue before
queue deletion and polls its listing for absence without repeating the DELETE.

`owner-claim-failed` is the hosted bootstrap failure, after an app may already
have been deployed. The CLI retains the observed POST path, HTTP status and
application error code even when a function hook throws a generic failure.
Correct owner authorization or token inputs and rerun deploy; unknown supplied
tokens should be left unset so rer issues a fresh one. The existing owner is
kept, and a successful claim retires the one-time token. A hook that fails
without an HTTP exchange can only supply its own cause. Seeds copy this guide
and `RUN-LOCALLY.md` for these recovery instructions.

The owner CLI accepts an AbortSignal as `signal` in its options. The public
`rer deploy` passes its lifecycle signal through provider requests and response
reads, health checks, polling waits and owned Git processes. Cancellation retains
the deployment record and releases its lock before returning. SIGTERM exits
`rer deploy` with status 143 (SIGINT: 130); a new granted command can resume with
a fresh credential. Unconfirmed creates retain their ownership uncertainty.

### Rotating an edition's installation-sealed D1 columns

Declare each installation-owned encrypted column in the Worker's `deploy.json`. The controller uses the receipt's owned `DB` and its declared installation key pair. For example, Pier's existing physical store uses this declaration.

```json
"installationSeals": [
  {"table":"pier_strong_factors","id":"operator_id","column":"secret","domain":"pier-native-factor"}
]
```

The ID must be the table's single TEXT primary key. The encrypted column holds a non-null TEXT envelope. Each column has a distinct, stable domain. Deploy the Worker that reads both keys before starting rotation. Its private server-side native adapter calls `sealInstallationValue(bindings, domain, id, value)` and `openInstallationValue(bindings, domain, id, envelope)` from `@runeditrun/rer/installation-seals`. New writes use the current key. The reader supports the earlier two-part base64 IV/ciphertext format with AES-GCM, SHA-256 of `domain + ':' + installation key`, and the UTF-8 row ID as additional authenticated data. Other legacy formats require a separately qualified adoption. The edition owns enrollment, replay counters, policy, consent and archive exclusions for factor material.

For rotation, run `rer deploy --rotate-secret INSTALLATION_KEY` in the deploying checkout. The checkout serializes rotation and reopen against the private custody file. The controller installs two SQLite triggers per declared column and records the declaration in `rer_installation_sealed_columns`. `rer_installation_retired_seals` records retired public key IDs. Both tables stay installation-local. The triggers fence late enrollment writes using untagged or retired ciphertext while allowing native updates to separate replay fields. The controller replaces ciphertext with a compare-and-swap, reopens every durable row with only the current key, and reads back the completion marker. Retirement requires the matching owned Worker receipt, key ID and exact verified column inventory.

Rotation checks each declared table for a non-TEXT ID or envelope, including NULL, before resealing that table. It stops with `invalid-installation-seal-row` or `invalid-installation-seal-value`. The saved key pair, Worker binding changes and write guards are already in place. Earlier tables can already be resealed. Repair the affected row using the edition's supported workflow, keep the saved pair, and repeat the rotation. While an older Worker is still serving, its retired-key or untagged writes fail with `installation-seal-write-refused`. Retry the write on the dual-reader Worker.

Portability keeps both registry tables and the rotation triggers local to each installation. Restore preserves destination write guards and leaves excluded stores alone. New archives can identify included seal columns by table and column name. Set `installationSeals` in the archive policy from the same declaration used by deploy, so a fresh destination can also recognize columns in older archives. Keep the environment's private key custody when moving a deployment.

`phase: "complete"` records the committed archive transfer. The import status and file receipt retain the verification state at that commit, including on repeated finalize. On a registered destination, `installationKeyReopen` counts the restored values with an unrecognized or different key tag and invalidates the affected verification marker. On a destination without a verified key ID, it counts every restored value of the included column as unverified. Key IDs are public tags. Use the edition's native reader to check readability under the destination key. When neither the archive nor the destination identifies the seal columns in a populated restore, `installationKeyInventoryUnknown` records that limitation.

If older keys are needed, restore their custody and run `rer deploy --reopen-installation-key KID` with one retained retired key ID. Reopen tries all retained keys and verifies every durable factor under the current key before retiring the previous binding. A later successful reopen has its own verification record. The original import receipt continues to describe the restore.

If interrupted, retain private custody and rerun the same command. Both keys remain available until verification and binding removal succeed. Retry scans the durable rows again. Keep previously registered columns in the declaration. For an older D1 snapshot, use the existing explicit retired-key reopen with its retained key ID and custody. Keep the dual-reader Worker deployed through recovery. A code rollback during overlap requires a compatible reader for both eras. After verified retirement, keep the current key and the tagged writer on put-back. Reverting a secret by hand or restoring only encrypted rows can separate ciphertext from its key.
