# {{name}}: agent instructions

{{name}} is a Run Edit Run seed at {{repository}} with the run site {{domain}}: a product its company runs or
changes to fit, with almost none of the owner's attention. `rer VERB` means
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`, `PIN` being the version in `package.json`.
<!-- if scripts/rer.mjs -->
This seed has a vendored launcher: use `node scripts/rer.mjs VERB` for `rer VERB`.
<!-- end if -->

## Launch for review

`rer dev` gives a local look and sets up a fresh checkout itself: allow ten minutes, rerun if the call times out.
Give the owner the `RER_READY` address and `RER_OPEN` link, a credential for the owner alone. Stop it with
`rer dev --stop`.

## Set up for a company

Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md) with the
company's records: `rer install`, `rer setup --answers PATH --non-interactive` (a private mode-0600 JSON file keyed
by `rer-setup.json`), `rer deploy`, `rer smoke`. Secrets go in a mode-0600 `--env-file`, never `deploy.json`, a command line or
Git. The owner's alone: a provider sign-in or approval click, a payment, a legal commitment.

## Change it

Read `CONTRACT.md`, then change anything to fit the company. Every private route and server function checks the
session and role itself. A lookup by a request-derived name uses `Object.hasOwn`. Applied migrations never
change; schema changes go in new numbered files. CI runs `rer verify`. Keep the
[agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md) current.
<!-- if docs/site.json -->
List new Markdown in `docs/site.json`.
<!-- end if -->

## Update and data

[take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md) merges a release;
a pin move is `node /path/to/base/foundation/pin-move.mjs --to VERSION`, then re-lock last.
Records come in at `/app/import`; backups follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on {{name}}

See `README.md`.
