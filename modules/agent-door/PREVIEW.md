# Automation preview authority

## Seed adoption

1. Refresh the [server-side agent door](ADOPTING.md#copy-committed-runtime-source)
   and its dependencies from the same Base commit, including
   `modules/specialist-events`, owner-claim and operator-auth. Keep
   `POST /api/rer/agent-policy` routed to `door.handle` before session middleware.
   Return its response bytes and headers unchanged.
2. Use signed Business settings with `bs_settings.owner_id`, the native
   operator-auth owner and bootstrap, and the import door's
   `ik_door_revoked_keys` ledger. Follow the [specialist key setup](../specialist-events/README.md)
   and apply its `schema.sql` once as a forward migration if that signer is
   absent. Keep sealed keys and installation state out of portable exports.
   Preview adds no table or column.
3. Use the same server-owned `specialistPairing` for the specialist key
   challenge and the door. This seed implementation needs an existing
   installation signer. Establish it with the verified challenge at
   `POST /api/rer/specialist-event-key` before enrollment. Keep the public
   key to check the optional response signature.
4. Supply a live server-side verification reader. Return `null` whenever
   installation verification, connection, Platform trust or Business authority
   is missing, stopped or uncertain, including when policy delivery is down.
   Read trusted installation state independently of the incoming policy and
   the relay. If the seed cannot do that, omit `preview`. The reference seed
   leaves it off.

```ts
const pairing = specialistPairing(db, ownerClaim, importDoorKey, sessionSecret)
const door = createAgentDoor({
  ...options, db, trust: ownerClaim,
  preview: {
    pairing,
    async verifiedInstallation() {
      const v = await readCurrentInstallation()
      if (!v?.connected || !v.verified || v.stopped !== false) return null
      return {
        issuer: v.issuer, appOrigin: v.appOrigin, installationId: v.installationId,
        business: v.business, nativeOwnerId: v.nativeOwnerId, verifiedAt: v.verifiedAtMs,
      }
    },
  },
})
```

`readCurrentInstallation` is the edition's integration. `verifiedAt` is the
current verification time in epoch milliseconds. Advance it on every new
verification, including reconnection. Use a fresh door with current trust
when bindings change. The operator named by `nativeOwnerId` must own the configured mailbox
and be the active owner mapped by the signed Business subject `owner_id`.
The reader must reflect disconnects and Stop even without an incoming
withdrawal. A seed cannot infer a remote change it has no way to observe.

## Policy and receipt wire

Deliver the usual JSON `{"policy":"<compact JWS>"}` with ES256 protected type
`rer-agent-policy+jwt` under the Platform ring. Keep the normal policy and
revision signature. Add the optional `preview_authority` only inside the
signed policy. The HTTP request body still contains just `policy`.

```json
{
  "preview_authority": {
    "v": 1,
    "generation": 1,
    "owner_id": "<Business owner subject>",
    "binding": {
      "issuer": "<preview issuer>",
      "kid": "<preview key id>",
      "publicJwk": { "kty": "EC", "crv": "P-256", "x": "<base64url>", "y": "<base64url>" },
      "actions": ["recent", "hold"]
    }
  }
}
```

The objects are closed. Use canonical unpadded 32-byte coordinates and a
dedicated public verifier. Keep its kid and key out of ordinary Platform,
installer and seed signing rings. Send no record, operation input or private
key. For withdrawal send the same three identifying fields and `"binding":null`.

- The outer `iss`, `aud`, `sub` and `business` must match Platform, the tool
  origin, installation and signed settings. Preview requires integer epoch
  seconds with `0 <= iat <= now < exp <= iat + 900` and
  `iat * 1000 >= verifiedAt`. Issue after verification, rounding up to the
  next second if necessary.
- Increase `seq` for ordinary authority changes. At equal `seq`, keep the
  Business, document, revision, pause, revocations and all other ordinary
  authority unchanged. Ordinary-only renewals retain the exact revision
  signature. When entering, renewing or leaving v1, a fresh signature is
  acceptable if both revision signatures verify under the trusted ring and
  all their signed claims match.
- Use an independent positive safe integer `generation` for the installation.
  Advance it for each enrollment, rotation and withdrawal. For example, at
  fixed `seq`, `revision` and `iat`, deliver ordinary policy, then binding A
  at generation 1, binding B at 2, then a null binding at 3. The door can
  acknowledge each of the three transitions in that same second.
- At equal `seq`, an older `iat` always fails. Equal `iat` requires a v1
  generation above the stored floor. All other refreshes require a later
  `iat` and a fresh `exp`. Even a higher `seq` cannot lower the generation
  or change scope, owner or binding at the same generation. Stale or
  conflicting deliveries return 409 `policy_stale`. Malformed or expired
  v1 returns 400 `policy_invalid`.
- Ordinary and unknown positive preview versions apply ordinary policy
  without preview. The door saves the generation floor and enrollment
  evidence in local `_preview` metadata alongside the decoded policy in
  `agent_door_state.envelope` in one conditional write. Send no `_preview`.
  An omission or unsupported version clears enrollment. Unverified v1
  records a floor only for preview purposes. Use a higher generation to
  enroll after that, after a verification, owner or signer change, or after
  restoring trust. A verified withdrawal has a receipt and no usable key.

The door checks HTTPS and the configured origin before enrollment.
Platform must accept only the direct HTTPS response from the verified
installation's configured origin. Do not follow redirects or count a relay,
a cached receipt or HTTP 200 alone. Match the closed response to the delivery,
including `seq`, `revision` and `preview_generation`. The only addition to
the normal response body is that generation inside `adopted`, for example
`{"seq":42,"revision":7,"preview_generation":3}`. Keep the usual `door.classes`
inventory. Acknowledging a null binding confirms withdrawal. It grants no
access. On a lost response renew the identical authority with a later issue
time. Expired or paused authority cannot be used.

This implementation also sends `RER-Policy-Signature`. Platform does not
require that header for a verified direct HTTPS answer. To check it, use
the current challenged installation key. The header is unpadded base64url
of the 64-byte P1363 ECDSA P-256 / SHA-256 signature over the UTF-8 bytes
below. Join the three parts with LF and no trailing newline.

```text
rer-agent-policy-adoption/1
<base64url without padding of SHA-256 of the exact compact policy string>
<exact JSON response body>
```

## Per operation and rollback

Call `await door.previewAuthority('recent')` or
`await door.previewAuthority('hold')` for each operation, including retries
and just before a delayed effect. Refuse on `null`. The result supplies
`binding`, `generation`, `installationId`, `business`, `owner_id`, native
`nativeOwnerId` and policy `exp`. Verify the operation's signature with only that
binding and enforce its issuer, kid, action, scope, generation and freshness
in the edition's preview handler. Keep the result server-side and discard
it after use. Never cache it or fall back to a static key. Base supplies
authority resolution, leaving record handling and operation wire to the seed.

To undo, disable the preview handlers. While still paired, deliver a higher
generation with a null binding and check the direct HTTPS acknowledgment.
Keep the ordinary sequence and revision if ordinary authority is unchanged.
If delivery is down, disable the live reader locally. Remove the `preview`
option and resume ordinary policy. Send a new ordinary sequence when rolling
back to an older door. Preserve the highest generation across rollback or
restore and re-enroll above it before enabling preview again.
