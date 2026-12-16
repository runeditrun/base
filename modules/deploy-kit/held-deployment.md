# Held owner upgrades

This private controller interface needs an independent maintenance service. There is no CLI
flag. An ordinary deploy may immediately serve, repair a schedule or finish a pending upload.
Never substitute an ordinary deploy for either phase.

## Select the kit before opening the owner record

The trusted launcher must verify the controller and every child against the approved immutable
package, including the actual dispatcher, module resolution, deploy kit and dependencies. Use
absolute, independently verified entries. A package version, PATH lookup or matching seed
callback cannot establish this. Require named imports `heldOwnerKit`, `ownerDeployHeld` and
`ownerActivateHeld` from that kit's `owner` module or `index.mjs` in both processes.

The controller sets `maintenance.controllerKit` to its verified `await heldOwnerKit()` over a
trusted channel. Check it against the independent pin before dispatch. Both held methods
remeasure the child's kit and require agreement before taking the lock. The measurement
checks both entry functions and hashes the sorted list of filename and SHA-256 pairs for
the kit's top-level `.mjs` files using `hash` from validation.mjs. Require regular, single-link
files. The measurement detects a mixed kit. It cannot authenticate its own loader or prove
which process the host launched. Verify the full package separately and keep it immutable.

## Controller contract

1. Resolve the canonical target with `ownerTarget(api,{project,environment})`, verify the installation,
   and use the existing owner's protected state path. Supply the **full effective declaration**
   from the reviewed source with the ordinary owner's cron and mail decisions already applied
   (including `withMailInputs` and any confirmed plain mail-off declaration). Use only the
   verified public planning inputs in `env`, including existing pairing trust as one unit.
   Preserve saved versus explicit import-door provenance. Never supply secret values.
   Retain the same declaration, inputs and artifact through recovery. A prefiltered plan
   cannot attest what was retired. The kit derives the binding plan under the lock on every
   entry, hashes all effective declarations before import resolution and uses ordinary account
   limits. Have the authority independently verify the declaration and retirement digests.
2. Establish the external hold, drain or fence old actors, verify the snapshot by independent
   restore, and close routes, previews and schedules before calling Base.
3. Call `ownerDeployHeld({api,target,declaration,env,localOnlyKeys,artifact,statePath,maintenance,signal})` with the kit's
   `cloudflare` client. It returns `{status:'held',operation,candidate,migrations}`. The candidate
   is a version ID and etag. The previous allocation remains selected. No health request,
   script PUT, allocation, route or cron change occurs. An unchanged build still needs activation.
4. After separate approval call `ownerActivateHeld` with those inputs, the activation authority
   and an explicit private `fetch` for health and built assets. It allocates the exact version,
   configures workers.dev with previews off, installs crons and verifies health, all behind the
   external fence. A successful result is `{status:'activated',operation,receipt}`. Verify it
   independently before the external service admits traffic or dispatch. Base never releases that fence.

### Authority

Configure `maintenance` in the trusted controller. Pin independent Ed25519 public KeyObjects
`holdKey` and `activationKey` outside the request, seed, owner state and response. Supply
`evidence`, `attest(challenge,signal)` and, only for activation, `authorize(approval,signal)`.
Use authenticated bounded transports and propagate Stop. Treat an unavailable service as a veto.

The evidence contains a unique `operation`, the exact `installation` (both 1–128 letters, digits,
underscore, dot, colon or hyphen), and lowercase SHA-256 digests. Bind `snapshot` to the verified
restore manifest, `fence` to the continuous exclusion record and `recovery` to protected records
that must survive unchanged. Supply `schemas` in order from the prior receipt through each
new file, including the initial boundary. Each digest covers the entire result of
`SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name` on an independently
verified reference. Include the authoritative ledger and implicit objects. Never learn expected
values from a suspect destination. Schema equality cannot prove retention of records.

Use UTF-8 `stable` from validation.mjs for signing and object hashes. The wire contract is
defined in [held-authority.mjs](held-authority.mjs). Every challenge binds the protocol, both
key hashes, evidence, target, prior receipt and allocation, D1 and namespaces, artifact,
controller kit, effective declaration, locked retirement list, fingerprint, bindings, ordered
history and range, mode, step, durable progress, random nonce
and issuance time in Unix milliseconds. The service must independently match them against
its current operation and verify signed source, active claimant, consent, settings, secret
custody and assets. Serialize operations across actors and consume each challenge once.
Reject stale operations even when the owner file or an old lease reappears.

Return the following exact statement plus `signature`, the unpadded base64url signature of the statement.
Expiry must be current and within 30 seconds of challenge issuance.

```js
({challenge, expires, held:true, snapshotVerified:true, excluded:true,
  oldWritersFenced:true, nonServingUpload:true, settled:true, recovery})
```

Only `poll-migration` requires `settled:false`. This authorizes reading the outstanding
import bookmark while its commit can still be in flight. It cannot authorize an ingest or
advance the journal. Every other step requires `settled:true`.

Read `recovery` independently each time. Require all named protections through commit and send.
Confirm that version uploads and asset transfers cannot serve, including through preview
addresses, and that outstanding effects from prior attempts are settled. A second key
must sign the exact `{statement,action:'activate'}` approval on every activation challenge.
Return just that signature. Refuse even a fresh signature request if the original decision,
grant, identity, generation, candidate or current authorization no longer holds.

## Failure and recovery

The installation lock serializes this file only. External exclusion must cover other checkouts,
old binaries, direct access, routes, services, scheduled work, deferred tasks, imports, restores,
settings, claims, issuance and all other writers. Block delayed work at commit and external
dispatch. Protect intake against loss. Keep the fence across process death, expiry, Stop,
Resume, partial activation, failed health and lost replies. There is no atomic provider
transaction joining a signature check to an effect.

* A verified begin journals version 2 before migration. Ordinary owner readers refuse it.
  The journal preserves the previous receipt and evidence digests. Retain both generations,
  signed decisions and independent backups outside this file. If begin is unconfirmed,
  keep the external hold even if the local file is still version 1.
* Re-enter staging with the same operation only at a proven boundary. Each import includes
  one file and its unique applied row. A pending migration requires the **next** exact ordered
  prefix, matching schema, retained records and explicit settlement of the original import.
  An absent row, even after an apparent rollback, requires independent recovery. Never
  replay uncertain SQL, adopt another ledger or edit history.
* A pending version, allocation, route or schedule stops both calls. Preserve the record,
  returned IDs if present and provider evidence. Reconcile outside Base. Never infer
  success from a matching fingerprint, health or an observed route. A verified checkpoint
  between activation steps or failed health can continue only under fresh activation
  authority. Configured triggers may already be on. The external fence must still hold.
* Completion saves a held checkpoint with health and the candidate file digest. Require
  independent settlement of that exact checkpoint at `settle-completion` before publication.
  Only then does the local name return to version 1 with the last maintenance evidence.
  A lost answer needs independent receipt and provider comparison. The final rename has
  no subsequent directory sync. Retain the external decision and exclusion across restart.

Supported scope is an existing healthy owner deployment on the derived workers.dev target,
one kit-shaped D1 ledger, append-only history, existing namespaces, unchanged configuration,
inherited secrets and explicit version readback. A paired installer requires existing confirmed
Business custody and the normal current installer grant. No first install, new resources,
custom names, settings changes, companion Workers, services, queues, KV, R2, email bindings,
alternate ledgers, pending ordinary changes or active first-owner proofs. An environment that
cannot prove private version upload, exact settings and module readback, protected assets,
or cross-actor exclusion must stay closed. A local lock, disabled route and empty cron list
alone cannot retire a delayed writer.
