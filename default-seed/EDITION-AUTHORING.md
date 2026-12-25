# Edition source authoring

Pin the published `@runeditrun/rer` package in the seed. Its public commands run
that pin; a seed does not need to carry `scripts/edition-authoring/`.

From an existing seed's Git root:

```sh
rer adopt-edition
rer refresh-base --ref FULL_40_HEX_BASE_COMMIT
```

`adopt-edition` creates `edition.json` describing the existing tracked local
source and `sources.lock.json` binding its working-tree bytes and authoring tools.
The initial lock also binds the generated recipe and the preserved or new copy
record, including an existing record that has not yet been staged. It uses
`rer-project.json`'s `projectId`, or the declared OPERATIONS project when no
project ID exists. It preserves an existing `base-copies.json` byte for byte;
without one it creates an empty record, which claims no Base copies. Existing
composition records remain historical evidence. It does not invent a
composition, infer copy mappings, regenerate source, stage files or commit.
Existing edition inputs cause a refusal; review them with their authoring tools.
Review and stage `edition.json`, `sources.lock.json` and any untracked
`base-copies.json`, and run the seed's tests before committing.

Refresh itself needs a Git root and a valid `base-copies.json`; the optional
edition recipe and source lock are not prerequisites. It updates recorded
verbatim copies, preserves acknowledged adaptations and refuses undeclared local
edits or rewriting existing migrations. Review those seed-side differences
explicitly. An absent, unadapted singleton is retired and named in `retired` and
its copy's `removed` list; repeating the same refresh does not recreate it.
Ordinary local absence is the removal signal, including an accidental deletion.
Absent files marked `skip-worktree`, `assume-unchanged` or `fsmonitor-valid`
are incomplete checkout evidence: refresh refuses before writes and names the
Git repair command. A recorded child beneath an uninitialized submodule refuses
with `git submodule update --init`; after initialization, refresh reads the
child's own index and bytes. Unreadable index evidence and deleted declared
adaptations also refuse.

Use the immutable full commit behind the release tag. Base-checkout form:

```sh
git clone https://github.com/runeditrun/base.git ../base
git -C ../base rev-parse 'rer-vVERSION^{commit}'
rer refresh-base --ref FULL_40_HEX_BASE_COMMIT --base ../base
# The original Base-checkout command remains available:
node ../base/edition-authoring/cli.mjs refresh-base FULL_40_HEX_BASE_COMMIT --base ../base
```

Refresh one module, such as the agent door after a pin update, with
`--copy PATH` (repeatable). Only the named recorded copies move; the rest keep
their revision and bytes, and workflow templates are not adopted. If the
selected copies need a file that belongs to another copy, refresh refuses and
names the `--copy` to add, because one copy never mixes revisions:

```sh
rer refresh-base --copy PATH --base ../base
```

Use the seed's recorded destination for `PATH`. Without `--ref` a Git-backed
refresh uses the Base tag named `rer-vVERSION` for the seed's exact package
pin. An explicit `--ref` selects a different immutable commit.

### Take shared dependency patches alone

Before an ordinary release, use a clean Base checkout at the reviewed commit
containing the patches. From a clean, frozen seed checkout run

```sh
node ../base/foundation/update-dependencies.mjs
pnpm install --frozen-lockfile
pnpm why vite semver
```

The command reads the template at Base HEAD and resolves the seed lock with
the project's pinned pnpm. It keeps rer pinned and leaves copies, migrations
and workflows alone. Use it even if the seed has no agent door or its door
is unrecorded. Do not add a copy record for this update. A later pin move
still requires a recorded door, provenance review and any migration consent.
An install or release alone does not request the patches.

Review the package and lock diff. Check Vite 8.2.6, semver 6.3.2 under Babel
core and helper-compilation-targets, and unchanged unrelated edges such as
Sharp's semver 7. The selection rules below apply to both commands. No edits
on repeat means no applicable manifest changes. Check custom graphs manually.

The command installs the resolved lock with scripts disabled. For editions
it uses the pinned package when its authoring digest matches the source lock,
even if historical scripts remain. Otherwise it uses the seed's own CLI.
It relocks and checks sources and refuses a toolchain change. Commit the
source lock and any refreshed project digests alongside the package changes.
Run the seed's usual tests and relock after further edits. On command failure
check the diff and reinstall from the restored frozen lock. After an interruption
restore the package, pnpm lock, project manifest and source lock together
from the clean starting point before retrying.

### Move the rer pin and agent door

Use a Base checkout that includes the pin-move script and target release tag.
From the seed root, run:

```sh
node ../base/foundation/pin-move.mjs --to 0.2.190
```

The script updates the exact package pin and pnpm lock, refreshes the recorded
agent-door copies to the tag's commit, and runs the seed's edition source lock
command last. For target tags carrying the Babel semver fix it also moves an
older Vite 8.2 dev pin (exact or caret, still locked below the template patch)
to the target template patch and applies the template overrides to Babel edges
locked at semver 6.3.1. Inspect custom overrides, mixed versions and other
ranges separately. An ordinary package install or a copy-only refresh leaves
these seed-owned package files alone. Review the resolved lock before release.

Add repeatable `--copy PATH` for other recorded dependencies.
Review each schema step before passing its repeatable `--edition-migration ID`.
Add owed migrations as new files and verify on restored data. Install from
the frozen pnpm lock and run the seed's typecheck and door conformance before
committing. A door passes the check of the rer released with it: where the pin
stayed behind, the failed check names the rer the door needs, from the release
that `record-base` and `refresh-base` write beside the copy (`rerRelease`). Stage file additions and removals for older source-check tools.
After further seed-side edits, run `node scripts/edition-authoring/cli.mjs lock`
again once the edits are complete.

### Mount owner-mail proof in an existing Worker

The foundation template and default seed already pass `mailProofDeployment: env`
to the operator-auth instance serving `/auth/*`. A package pin move refreshes
the recorded agent door. It can leave a Worker's edition-owned or copied auth
dispatcher at its previous revision.

For an edition with Base's `oa_` auth database and an older dispatcher, import
the proof handler from the rer package containing this change. In
`src/auth.server.ts`, supply the same effective auth config and ordinary mail
transport the deployed edition uses. Mount it before the older auth dispatcher.

```ts
import { createOwnerMailProofHandler } from '@runeditrun/rer/modules/operator-auth'

const ownerMail = createOwnerMailProofHandler((env: Bindings) => ({
  db: env.DB, config: authConfig(env), mailSender: operatorMail(env), mailProofDeployment: env,
}))

// Inside the Worker request handler, with the effective runtime bindings
const proof = await ownerMail(request, env)
if (proof) return proof
```

Pin rer 0.2.191 or later before adopting this route. That version makes an
empty `MAIL_PROVIDER` fail smoke as an unverifiable sender. Use an explicit
`MAIL_PROVIDER=none` for an installation with mail disabled. Cabin and Stump
v0.1.5 can keep their own sign-in, role policy and mail selection.
Rebuild the Worker and refresh the seed's source lock after editing its entry.

Deploy supplies the fingerprint, release version and Worker version metadata.
Smoke signs the proof with the deploying checkout’s session secret. Editions
that derive a separate key for their own email links pass the original deployed
session secret in the proof handler’s config.

#### Adopt mail proof on an existing auth database

Use the rer release containing `legacy-mail-proof.mjs`. Keep all applied SQL
files byte-for-byte. For a seed with native people and sessions, identify the
physical table holding its stable `id` and `email`. Slate uses `members`, Linen
uses `users`, and Pane and the reference seed use `oa_operators`. Inspect the
existing `oa_operators` and `oa_bootstrap` projections. They must identify the
installation's active owner, their current email and authority version, and
the claimed operator ID. A change of authority must advance the native version.

Generate a migration for that physical table. For example, in a Slate checkout
with 0070 as its last migration, use 0071 in its declared D1 directory.
The shell's noclobber option protects an existing migration file.

```sh
(set -C && node node_modules/@runeditrun/rer/modules/operator-auth/accounts/schema/legacy-mail-proof.mjs members > migrations/core/0071_owner_mail_proof.sql)
```

The migration creates missing objects with `IF NOT EXISTS`. Review any existing
objects with those names for compatible definitions. `oa_limits` reserves each
signed nonce once. `oa_owner_mailboxes` records the verified ID, version and
email, with deletion cascading from the physical account. The
`oa_owner_mailbox_address_changed` trigger clears proof on an email change,
including a later change back. The `oa_mail_proof_owner` view checks the
current bootstrap, role and status. The migration leaves existing rows intact.
The same migration creates the shipped empty `oc_idp_grants` ledger if it
is absent. It preserves a seed's existing grants and one-use constraints.
The generator also installs `oa_local_mail_authority`. This table starts empty
on upgrade. It binds the owner revision to a verified mailbox on this
installation.
If the edition has already applied the earlier generated migration, leave it
unchanged and add `modules/operator-auth/accounts/schema/local-mail-authority.sql`
under its next unused number. Deploy the matching writers and reader together.
Fresh Base reference migrations are `0046_owner_mailboxes.sql` and
`0047_local_mail_authority.sql`. New foundation compositions use `0017` and
`0018` for the same SQL.

For Base accounts, use the packaged operator-auth session writer, or refresh
the seed's recorded auth copy. For native accounts, adopt the packaged native
auth composition and append the following statements to the same guarded D1
batch that consumes the link and issues the native session. Use the same call
in the adapter's verified provider session transaction.

```ts
import { verifiedOwnerMailboxStatements } from '@runeditrun/rer/modules/operator-auth'

// In consumeLink or bindAndIssueSession, take person and verifiedOwnerEmail
// from Base's server-side adapter input.
statements.push(...verifiedOwnerMailboxStatements(db, person, verifiedOwnerEmail))
```

Base supplies that email on a hosted owner’s confirmed magic link or a trusted
provider proof of that same address. The write rechecks the ID, version and
mailbox against the live owner projection. A bootstrap, CLI sign-in, dev
identity or configured provider association alone grants no mailbox proof.
Managed relay and Cloudflare both require this installation’s proof for the
current owner email and version. After an email or version change, the owner
confirms the current email again.

#### Claim adapters, mailbox authority and linked sign-in

Use Base's shipped `createOwnerClaimHandler` for the signed Business v1
installation claim. A valid claim creates the owner session and consumes
the installation-bound JTI once. Its signed fields identify the configured
owner, but carry no assertion of mailbox verification. Have the owner request
and confirm their normal sign-in email before checking either sender.

For an IdP installation grant use `createIdpOwnerClaimHandler` on the
unclaimed installation, including the approved dependency callback's
`claimOwner(token)`. Pass the provider pin from the verified callback when
available. The handler verifies the pinned issuer's signature, audience,
subject, installation sector, lifetime and fresh verified owner email. Its
single D1 batch commits the completed owner claim, session, consumed
`oc_idp_grants` row, verified mailbox and installation-local authority.
A seed using a native claim adapter must preserve the signature checks,
provider pin and atomic admission in `modules/owner-claim/transaction.mjs`,
including its call to `localGrantStatements` with the newly issued session. A Business claim, an
ordinary IdP login, a session or a new migration must never insert an IdP
grant. Existing claimed installations can establish mailbox proof by
confirming an owner email without repeating setup.

Keep `oc_owner_claims` and `oc_idp_grants` as replay history wherever edition
policy carries them. The Base archive engine excludes `oa_owner_mailboxes` and
`oa_local_mail_authority` from archives and clears both on the destination in
the successful restore transaction. Custom archive formats must enforce both
rules. Never backfill authority from a consumed claim. After restore or upgrade, the owner confirms
their email once to re-enable owner mail for both managed relay and Cloudflare.

Qualify both routes on separate empty local databases with synthetic owners.
Exercise the signed claim, then confirm the actual link captured at the mail
edge. Exercise the approved IdP claim on the other database. Require the
managed sender test to reach the ordinary sender once, match its receipt and
reject replay. A loopback recorder smoke also exercises sender wiring, but
uses its own recipient check and cannot establish production mailbox authority.

Pass the installation's server-side `INSTALLATION_KEY` (and the previous key
during rotation) to the **effective operator-auth config** that resolves the
linked provider, as well as the dependency handler. After actual link approval,
GET the signed-out sign-in page, follow its local redirects and confirm the
page displays the linked sign-in option. Stock smoke suppresses its sender
test when required health, entry or requested company-name checks fail.

#### Run the built seed's smoke locally

After building, add these commands to the seed’s verify journey. Use the name
visible on its signed-out entry.

```sh
rer smoke --local recorder --company-name "Example Company"
rer smoke --local none --company-name "Example Company"
```

Each run starts the emitted Worker in Miniflare, applies the seed's `DB`
migrations to a fresh D1 and uses synthetic deployment bindings. The local
mail edge accepts the configured test owner's sender test and returns its
Message-ID. Smoke checks exactly one matching receipt in recorder mode, and
an explicit mail-off skip with zero deliveries in none mode. External requests
are refused. No deployment record, provider account or saved setup is required.

The declared signed-in core requires a declared setup-token or signed owner claim
and Base operator-auth's member email-link schema. Smoke claims a fixture owner, opens its own
audited admin account, redeems the ordinary one-use link, runs the declared
steps and cleanup, then closes the account and disposes the runtime. A seed
without a core declaration runs the generic checks. Use plain `rer smoke` for
a deployed environment.

### Acquire Base source for refresh

Without `--base`, the helper clones the declared Base source as a temporary bare
Git repository and reads committed blobs. The default publisher identity
`runeditrun/base` resolves to `https://github.com/runeditrun/base.git`. A legacy
record repository or an edition's Base source URL is still honored. No source
scripts run, and the temporary clone is removed. `--base` is relative to the
seed root; it must contain both the recorded and target commits. If a history
comparison cannot be established locally, online refresh fetches just the two
immutable comparison tips from that checkout's origin (or the declared Base
remote) into a temporary bare repository. This avoids shallow boundaries without
requiring a full Base clone or changing the supplied checkout. The fetch requests
no tags or other branches and has a 60-second transport deadline. Its temporary
repository is removed after comparison. A failed acquisition refuses before
refresh writes, naming both revisions, the remote and a complete one-line repair
command. Offline refresh never fetches; incomplete ancestry gets the same repair
guidance for use when online.

For a GitHub source, the compatibility flag `--from-api` now uses Git over HTTPS:

```sh
rer refresh-base --ref FULL_40_HEX_BASE_COMMIT --from-api
```

It spends at most **0 GitHub REST calls**, measured at the process edge, regardless
of tree size. Immutable commits, full ancestry and blobs arrive in Git packs;
blob hashes are verified locally and cached within the process. This requires
Git HTTPS access and uses Git's existing authentication configuration, without
reading a token. `--base <blobless clone>` also spends no REST allowance.

Required edition edits still refuse without their named `--edition-migration ID`
consents, and consent leaves the edition-owned edits owed. Repeating a refresh
adds no new copies. Acquisition failures identify the exact repository and
immutable commit that failed before changing files or records; transport stderr
is withheld. There are no automatic retries or source scripts. Choose this flag
separately from `--base`, `--base-archive` and `--offline`. Plain extracted
directories cannot establish migration ancestry. Workflow-template matching
remains limited to the requested snapshot, preserving unmatched seed-owned workflows.

For offline use, supply `--offline --base CHECKOUT`. Without a checkout refresh
refuses plainly; it cannot refresh from hashes alone. Offline Git reads use an isolated
repository with the checkout’s object store and no remotes, including on Git 2.43.
They cannot launch promisor lazy fetches. If a partial
checkout lacks a required object, refresh preserves the record and names the
online refresh command to acquire it; retry offline after that command succeeds. Acquisition failures name
the public clone command and `--base`; an unavailable or malformed ref names how
to resolve/fetch an immutable release commit. Refusals preserve copy records.
`--record PATH` selects another contained copy record.

The package also includes the existing authoring CLI for recipe and copy work:

```sh
node node_modules/@runeditrun/rer/edition-authoring/cli.mjs inspect
node node_modules/@runeditrun/rer/edition-authoring/cli.mjs lock
node node_modules/@runeditrun/rer/edition-authoring/cli.mjs check
node node_modules/@runeditrun/rer/edition-authoring/cli.mjs verify-base --offline
node node_modules/@runeditrun/rer/edition-authoring/cli.mjs record-base LOCAL_PATH BASE_PATH FULL_COMMIT --base ../base
node node_modules/@runeditrun/rer/edition-authoring/cli.mjs adapt-base LOCAL_FILE
```

Stage intentional source changes before `lock`, then review and commit the lock.
Refresh does not silently update a source lock. See Base's
[authoring protocol](https://github.com/runeditrun/base/blob/main/edition-authoring/README.md)
for comparisons, retained origins and release operations. Existing seeds with
local authoring scripts can continue using them unchanged.

Both public verbs accept `--help`, `--cwd PATH`, `--non-interactive` and `--json`.
Help exits 0 before configuration, adapters or tools. `describe --json` includes
the verbs without requiring seed adapter declarations. Their bootstrap policy
comes from the command contract: project-code commands run the seed's exact
installed package pin, installing that pin when needed.

With `--json`, stdout is newline-delimited event objects. Success ends with
`{version:1, verb, event:"result", ok:true, exitCode:0, ...details}`. Adoption
details include `adopted`, `created`, `record`, `preservedCopyRecord` and `next`.
Refresh details include `refreshed`, `record`, `copies`, `retired`, `adapted` and
`next`; each copy reports `path`, `from`, `files`, `added` and `removed`.
Refusal emits an `error` event with `code`, `message` and `exitCode`, then a failed
`result`; authoring safety refusals exit 4 and malformed invocations exit 2.
Node selection or package bootstrap can emit progress events before the result.
