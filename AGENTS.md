# Base

Base is the source of `rer` (`@runeditrun/rer`) and the seeds it runs: a reference app in `default-seed`, shared
modules, and tools for authoring editions. The goal is a company's tools running on it with
almost none of its owner's attention. Any part may be changed to fit the company that runs it.

## Launch for review

When asked to launch, run or review Base, run this from the repository root and nothing else:

```sh
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev --cwd default-seed
```

`VERSION` is the newest version `npm view @runeditrun/rer time` lists that is at least ten minutes old (`@latest` can
name one npm cannot install yet). It sets itself up: allow ten minutes; rerun if it times out. Give the
owner the `RER_READY` address and the `RER_OPEN` link, a credential for the owner alone. Stop it with
`rer dev --stop --cwd default-seed`.

## Commands

`rer` means that `npx` line with a verb after it: install, setup, dev, build, verify, deploy, smoke, signin, export,
import, describe. `rer signin --as operator` opens a deployed tool as a member, to check a deploy; an agent's
regular work uses its own grant (`rer agent-grant issue`) at the tool's `/mcp`. `rer --help` holds the rest. Run
them in a runnable seed, not a family authoring folder.

## Working in Base

- Pull requests target `main`; CI (Verify) must be green at the exact SHA.
- Clean Linux box: `bash scripts/agent-bootstrap.sh && pnpm verify`.
- `test-budget.json` caps the tests: delete or replace one before adding.
- A change to any source `cli/export.mjs` lists (`cli/`, `modules/deploy-kit` and others) also changes its copy in
  `default-seed/scripts/base-cli`: run `node scripts/export-cli.mjs default-seed` twice and commit both results.
- Beacon and HappyToHelp are edition-owned: never regenerate them from family source. Authors read
  `export/AGENTS.md` and `edition-authoring/README.md`.

The owner's alone: a provider sign-in or approval click, a payment, a legal commitment. Everything else, do.
