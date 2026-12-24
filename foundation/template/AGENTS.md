# {{name}}: agent instructions

{{name}} is a Run Edit Run seed at {{repository}} with the run site {{domain}}: a product its company runs or
changes to fit. `rer VERB` means
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`, `PIN` being the version in `package.json`.
<!-- if scripts/rer.mjs -->
This seed has a vendored launcher: use `node scripts/rer.mjs VERB` for `rer VERB`.
<!-- end if -->

## Launch for review

`rer dev` gives a local look and sets up a fresh checkout itself: allow ten minutes, rerun if it times out.
Give the owner `RER_READY`'s address; `RER_OPEN` is a credential for the owner alone. Stop it with
`rer dev --stop`.

## Set up for a company

Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md) with the
company's records: `rer install`, `rer setup --answers PATH --non-interactive` (private mode-0600 JSON keyed by
`rer-setup.json`), `rer deploy`, `rer smoke`. `rer signin` prints the owner's one-time link, `--as operator` a
member link for checking a deploy, `--mail` sends the owner's sign-in mail. An agent's regular work never uses a
person's session: it calls `/mcp` with its Business token or its own grant from `rer agent-grant issue` (up to 90
days). If the door lacks the tool or the grant answers 404, add the tool or
[wire the grant](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md#installer-issued-agent-grants).
Secrets go in a mode-0600 `--env-file`, never `deploy.json`, a command line or Git. The owner's alone: a provider
sign-in or approval click, a payment, a legal commitment.

## Change it

Read `CONTRACT.md`, then change anything to fit. Every private route and server function checks the session and role
itself. Applied migrations never change; schema changes go in new numbered files. CI runs `rer verify`. Keep the
[agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md) current.
<!-- if docs/site.json -->
List new Markdown in `docs/site.json`.
<!-- end if -->

## Update and data

A newer rer and agent door: [move the pin](https://github.com/runeditrun/base/blob/main/export/EDITION-AUTHORING.md#move-the-rer-pin-and-agent-door)
with `node /path/to/base/foundation/pin-move.mjs --to VERSION`, then regenerate the source lock last.
Records come in at `/app/import`; [back up and restore](https://github.com/runeditrun/base/blob/main/export/RUN-LOCALLY.md#back-up-and-restore-this-installation).

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on {{name}}

See `README.md`.
