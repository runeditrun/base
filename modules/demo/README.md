# Demo mode

Import `withDemo` first in the Worker entry and wrap the worker with
`withDemo(worker, { seed })`. It changes behavior only with `RER_DEMO=1`.
Production build/deploy refuses that setting; ordinary builds keep real effects.

The Worker refuses it too, because a demo lets its visitor in as the owner. It
ignores `RER_DEMO`, says so in its log and runs as the real tool, with real
sign-in and real effects, when it carries a deployment's identity
(`RER_DEPLOY_FINGERPRINT`, `RER_DEPLOY_SOURCE`, `RER_VERSION`), when it is linked
to a Business and not local (`RER_INSTALLATION_ID`, `RER_BUSINESS_TRUST`), or when
its store had an owner before the demo began. A demo therefore starts on an empty
store: its first request writes a `started` mark in `rer_demo` before anyone
claims it, and until that is settled no fence is lifted. Only `rer dev --demo`,
which serves this computer from a throwaway store, may find its owner already
there. A seed with its own accounts passes `owner`, which also answers that
question.

- Public internet reads and checks run for real: pages, feeds, previews and
  monitor probes against any URL. GET, HEAD and OPTIONS use the real network.
  A check using POST uses `fetchDemoRead(url, init)` to declare read intent.
  Redirects pass through the same policy at every hop.
- Third-party writes are mocked: external POST, PUT, PATCH and DELETE, message
  APIs and webhook URLs return success without contacting their destination.
  Common mail, SMS and chat providers receive their normal success envelope;
  generic JSON writes receive their submitted resource with a generated ID.
  For an SDK, binding or another non-HTTP transport use
  `demoEffect(() => realSend(), () => providerSuccess)` around the effect.
  Without `RER_DEMO` this always executes `realSend`. A seed with a richer
  provider response should supply its own exact success shape this way.
- Mail in local dev and demo is silently suppressed. There is no outbox or
  blocked-send UI. Logs contain only the mocked request's method and host.
- The configured owner's authenticated session supplies step-up proof inside
  its own demo, including owner invitations and role changes. The demo guard
  must be active; ordinary hosted instances still require real proof. Each
  visitor's separate session secret and store reject other visitors' cookies.
- `seed(env, { ownerEmail, now })` runs once after the owner exists and must
  be idempotent. Its only table is the demo's throwaway `rer_demo` marker.
- Base adds ` Demo` to the document title, including client-side navigation.
  Put `data-rer-name` on the product's text label, for example
  `<span data-rer-name>Uptime</span>`, to show **Uptime Demo** in its nav.
  The same attribute shows **Uptime Dev** under the local dev wrapper. No bar,
  layout offset or timer is injected. In demo mode a **Run <Seed>** link sits
  beside each marked navigation label and opens `https://<domain>/run`. The
  existing `demoSockets()` Vite plugin supplies the public `name` and canonical
  run-site `domain` from `deploy-demo.json` and the command adapter's
  `site.declaration` (normally `deploy-site.json`); an explicit HTTPS `/run`
  `runUrl` in the demo declaration takes precedence and is validated for both
  local and hosted demos. No per-seed link is required. CSS adds the label suffix without
  changing the application's hydrated text; CSP allows exact hashes only.

  The exit uses only spare space beside or directly below the label and truncates its own text.
  It stays out of the host layout, preserving sibling rectangles and document
  width relative to the same header with the Demo suffix but no exit. It never
  repairs an already overflowing host header. With no readable room it remains
  a keyboard stop; keyboard focus reveals the full link above clipping ancestors.
  The full name is also its accessible name and title. The host keeps ownership
  of its responsive layout.

## Uploads nobody read

`withDemo` finishes the upload of every answer, demo or not (`finished-upload.mjs`). An answer that leaves while its
request body is unread, such as a 401 before the body is parsed, makes local workerd close the connection, and under
`rer dev` that call or the next one can read a plain-text 500. A seed adds nothing. Status, headers and body stay as the
seed gave them. At most 8 MB and two seconds are spent on a body, so a larger or slower upload is cut off. A seed that
passes `new Request(request, …)` on answers with a body this wrapper cannot see any more: finish that copy with
`rejectedResponse(copy, response)`.

## Owner-claim-status door

`withDemo` also mounts Base's owner-claim-status door (`owner-claim-status.mjs`) on every seed, demo or not: the
optional stronger binding of one installation to one Business. When the deploy set `RER_OWNER_CLAIM_*`,
`POST /api/rer/owner-claim-status` answers Run Edit Run's signed grant (ES256 under `RER_OWNER_CLAIM_PUBLIC_KEYS`, bound
to the issuer, installation, app origin and `OWNER_EMAIL`, at most 300 seconds) with the installation's active native
owner, its import switch and the deployment. Without those settings it answers 404. It writes nothing. While the signed
Business link is in force the switch reads open until the owner turns
[imports](../agent-door/ADOPTING.md#imports-in-an-app-linked-to-a-business) off, agents are paused or the link ends.
The answer's `rer-import-switch` header names what the switch says: `open`, `off`, `paused`, `ended`, `deployment` or
`unlinked`. A release without the switch sends no such header.
A seed without import-kit tables has no import door: linked or not, it reports `enabled: false` and nothing revoked. The
header then still says `off`, `paused`, `ended`, `deployment` or `unlinked` where that holds, and is absent otherwise. Pass
`importDoor: env => ({ key, enabled })` to report one door's revoked keys, and its switch while there is no link;
`enabled` also names a door that is not import-kit's. Without it every door's revoked keys count and an unlinked seed
reads open only where a door row is enabled.

On a 200, two more headers can come with the answer; the JSON body is the same with or without them.
`rer-owner-can-sign-in` is `true` or `false`: whether the owner can get in from the app's own sign-in page now, without an
agent. Pass `ownerCanSignIn: (env, ownerId) => …`; with Base's operator-auth that is
`operatorAuth(env).ownerCanSignIn?.(ownerId)` (an owner key, a linked identity provider that knows them, or mail that is
set up). Without it, or where it cannot tell, there is no such header. `rer-owner-proof` is there when the deployment holds
`RER_OWNER_PROOF_SECRET`, which `rer deploy --pair` carries from the trust file of a company that keeps its Cloudflare key
to itself: an HMAC over the origin that was asked, those headers and the exact body (`../owner-claim/owner-proof.mjs`), so
the Business can tell this app from any other server at its address. A refusal carries neither. Never print the secret.

A seed that carries its own door keeps it: an answer marked `rer-owner-claim-door: seed` (every answer of
`foundation/runtime/owner-claim-status.ts`) stands, and the path is never answered twice. A seed's 503 also stands:
a busy seed (an overloaded store, a Durable Object reset) may not have reached its own door, so Base's door never
answers over it. Any other answer a seed gives on this path is replaced by Base's door, so no session or origin guard
stands in front of the signed read.

Public sockets, WebSockets and event streams remain usable for checks. The
local sockets guard and hosted egress retain a small direct mail/SMS denylist;
use the effect helper for such sends. Hosted demos keep their isolated
container, Turnstile, per-IP start limit, TTL/idle end and maximum instances.
See [adoption and hosting](https://github.com/runeditrun/base/blob/main/export/DEMO.md).
