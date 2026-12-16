# Held owner upgrades

This private controller interface needs an independent maintenance service. Use named imports
`ownerDeployHeld` and `ownerActivateHeld` from the deploy kit's `owner` module or `index.mjs`.
There is no CLI flag. Stop if either export is missing. An ordinary deploy may immediately
serve, repair a schedule or finish a pending upload.

## Controller contract

1. Resolve the canonical target with `ownerTarget(api,{project,environment})`, verify the installation,
   and use the existing owner's protected state path. Produce the plan with `ownerPlan` on the
   exact reviewed declaration and artifact. Retain the same inputs through recovery.
2. Establish the external hold, drain or fence old actors, verify the snapshot by independent
   restore, and close routes, previews and schedules before calling Base.
3. Call `ownerDeployHeld({api,target,plan,artifact,statePath,maintenance,signal})` with the kit's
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
fingerprint, bindings, ordered history and range, mode, step, durable progress, random nonce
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
* After verified completion the owner record returns to version 1 with the last maintenance
  evidence. A lost final response requires independent receipt and provider comparison.

Supported scope is an existing healthy owner deployment on the derived workers.dev target,
one kit-shaped D1 ledger, append-only history, existing namespaces, unchanged configuration,
inherited secrets and explicit version readback. A paired installer requires existing confirmed
Business custody and the normal current installer grant. No first install, new resources,
custom names, settings changes, companion Workers, services, queues, KV, R2, email bindings,
alternate ledgers, pending ordinary changes or active first-owner proofs. An environment that
cannot prove private version upload, exact settings and module readback, protected assets,
or cross-actor exclusion must stay closed. A local lock, disabled route and empty cron list
alone cannot retire a delayed writer.
