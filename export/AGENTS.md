# Agent instructions

You are building or changing a seed: a complete product a company runs as it is or changes to fit. Its owner's agent
will edit any part (UI, rules, schema, infrastructure), so write it to be edited. The goal is the company's tool
running with almost none of its owner's attention. The owner's alone: a provider sign-in or approval click, a payment,
a legal commitment.

Read `README.md`, `CONTRACT.md`, `BASELINE.md`, `HANDOVER.md` and `.seed/intent.md`; recorded owner requirements
bind until the owner changes them. The owner's guide is rendered by
`node foundation/seed-agents.mjs --write SEED` from Base's `foundation/template/AGENTS.md`.

## Work from the product

Decide the journeys first, then build what they need. The maintained stack is TypeScript, Hono, Vite
and React with TanStack Start, shadcn/ui, Tailwind and Drizzle on D1, in one Cloudflare Worker; use another where it
serves better. No mock application code and no fallbacks that hide failure; mocks belong in tests.

- Every private route and server function checks the native session and role itself.
- A lookup by a request-derived name uses `Object.hasOwn` or a `Map`; `constructor` and `__proto__` answer 404.
- Applied migrations never change; schema changes go in new numbered migrations. `seed.json` declares externals,
  secrets and costs truthfully.

## The contract

A change that ships or alters a clause updates its row in `CONTRACT.md`'s Status table in the same pull request.
Never hand-edit `ACCEPTANCE.md`, `docs/CLAIMS.md` or generated rows. After a contract edit run
`node src/base/contract-docs.mjs write`, then `check`. Landers regenerate after a rebase with these lines, and
re-lock last (never edit a digest or `sources.lock.json`):

```text
Lander-Regenerate: node src/base/contract-docs.mjs write
Lander-Regenerate: node scripts/edition-authoring/cli.mjs lock
```

CI runs `rer verify`. Run the tests you touch, record guarantee changes in `RELEASE.json`, keep
`HANDOVER.md` accurate, and never regenerate over an owner's fork.
