# {{name}}: agent instructions

{{name}} is a Run Edit Run seed at {{repository}} with the run site {{domain}}.
Run commands from the seed root. In a package-pinned seed, `rer VERB` means
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`, where `PIN` is the
exact `@runeditrun/rer` version in `package.json`.
<!-- if scripts/rer.mjs -->
If this seed has a vendored launcher, use `node scripts/rer.mjs VERB` for
`rer VERB`.
<!-- end if -->

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address; `RER_OPEN` is a sign-in credential for the owner only.
Stop with `rer dev --stop`.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`, using the company's
details and owner mailbox. Follow
[bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. CI runs `rer verify`.
`rer deploy` deploys to the owner's account with settings in a private
`--env-file`; `rer smoke` then checks that environment. Every private route and
server function checks the native session and role itself. The owner handles
provider sign-in and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag. For a rer pin move, run
`node /path/to/base/foundation/pin-move.mjs --to VERSION` from the seed root.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
current with the rer pin, and enforce its authority, grants and consent at the
server. Keep applied migrations byte-for-byte; schema changes go in new
numbered files. Incoming records go through the product's signed-in move-in
flow; follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).
<!-- if docs/site.json -->
List new Markdown in `docs/site.json` as a page or GitHub-only file.
<!-- end if -->

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on {{name}}

Use native owner/operator sessions and enforce the actor’s role in each private
server handler. Keep secrets and data access in server-only modules. Keep the
seed’s setup answers and declared journeys aligned with its contract.
