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
   challenge and the door. Platform must challenge the installation at
   `POST /api/rer/specialist-event-key` and retain its verified public key.
   The receipt path can only open an existing signer.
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
revision signature. The only new top-level member is optional.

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
- Increase `seq` for policy changes. Equal `seq` only refreshes `iat` and
  `exp` with a later `iat`. Use a positive safe integer generation increasing
  across the installation for each enrollment, rotation and withdrawal.
  Same-generation refresh requires identical scope, owner and binding.
  Stale or conflicting replay returns 409 `policy_stale`. Malformed v1
  returns 400 `policy_invalid`.
- Ordinary and unknown positive preview versions apply ordinary policy
  without preview. The door saves the generation floor and enrollment
  evidence in local `_preview` metadata alongside the decoded policy in
  `agent_door_state.envelope` in one conditional write. Send no `_preview`.
  An omission or unsupported version clears enrollment. Unverified v1
  records a floor only for preview purposes. Use a higher generation to
  enroll after that, after a verification, owner or signer change, or after
  restoring trust. A verified withdrawal has a receipt and no usable key.

A verified adoption adds only `preview_generation` inside `adopted` and a
`RER-Policy-Signature` response header. The response retains the normal door
class inventory. For example, the adopted portion can be
`{"seq":42,"revision":7,"preview_generation":3}`. The signature is unpadded
base64url of the 64-byte P1363 ECDSA P-256 / SHA-256 signature over the UTF-8
bytes below. Join the three parts with LF and no trailing newline.

```text
rer-agent-policy-adoption/1
<base64url without padding of SHA-256 of the exact compact policy string>
<exact JSON response body>
```

Platform must verify this signature with the current challenged installation
key and match the exact delivery, sequence, revision and generation. A relay
receipt, HTTP 200, unsigned body or an old receipt cannot establish readiness.
Treat a null binding as confirmation of withdrawal. On a lost response renew
the identical policy with a later issue time. Expired or paused authority
cannot be used.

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

To undo, disable the preview handlers, deliver a higher sequence and generation
with a null binding, and verify its signed receipt while still paired. If
delivery is down, disable the live reader locally. Omit the option and return
to ordinary higher-sequence policy. Older doors require a new ordinary sequence
after rollback. Preserve the highest generation across rollback or restore and
re-enroll above it before enabling preview again.
