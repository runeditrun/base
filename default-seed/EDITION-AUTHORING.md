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

### Move the rer pin and agent door

Use a Base checkout that includes the pin-move script and target release tag.
From the seed root, run:

```sh
node ../base/foundation/pin-move.mjs --to 0.2.190
```

The script updates the exact package pin and pnpm lock, refreshes the recorded
agent-door copies to the tag's commit, and runs the seed's edition source lock
command last. Add repeatable `--copy PATH` for other recorded dependencies.
Review each schema step before passing its repeatable `--edition-migration ID`.
Add owed migrations as new files and verify on restored data. Install from
the frozen pnpm lock and run the seed's typecheck and door conformance before
committing. Stage file additions and removals for older source-check tools.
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
Smoke uses the deploying checkout's session secret. The proof uses the bound
owner address and the sender's acceptance receipt. A production relay needs
a mailbox verified on this installation. Cloudflare sender tests additionally
require the local witness from its verified IdP owner claim. Keep the claim
and grant ledgers for replay prevention. Their history cannot mint mail
authority during migration or restore.

Apply the owner-mailbox schema for the edition's physical owner table, then
`modules/operator-auth/accounts/schema/local-mail-authority.sql`, each with an
unused migration number. The new authority table starts empty on upgrades too.
Use the current `verifiedOwnerMailboxStatements` in the guarded native
confirmation or verified-provider session batch. Refresh the verified sign-in writer, IdP claim
transaction and proof reader together. Existing owners can confirm their
normal sign-in email on the destination for managed relay. A local IdP
witness is written only when a verified installation grant is consumed.
Keep `oa_owner_mailboxes` and `oa_local_mail_authority` outside every archive.
Custom restore adapters must also clear destination copies of both in the
successful restore transaction. Preserve consumed JTIs and existing replay
constraints. Apply the same rule in native projections and archive manifests.

In a disposable Worker, run public `rer smoke --company-name NAME` against
the built app. An explicit `MAIL_PROVIDER=none` reports owner mail as unrun.
For an enabled sender, a loopback recorder must receive the owner test and
return HTTP 202 with its Message-ID in `messageId`. Missing capability,
unverified ownership or a missing acceptance ID must fail the check.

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
