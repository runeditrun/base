# rer command source

This is the source of `rer`, the Run Edit Run command, published as `@runeditrun/rer`. `bin/rer.mjs` dispatches
`main.mjs`; each verb has its own modules here. `rer --help` lists the verbs, `rer VERB --help` the flags and
`rer describe` what a seed's command actually does. `global/` holds the package's launcher and its README.

## Who runs it

- A seed pins an exact `@runeditrun/rer` version and runs `rer VERB` from its root.
- Base's `default-seed` carries a vendored copy under `scripts/base-cli`, run as `node scripts/rer.mjs VERB`.
- Any machine can install the launcher once with `npx -y @runeditrun/rer cli install`.

## Changing it

1. Edit the source here (or another source `cli/export.mjs` lists, such as `modules/deploy-kit`).
2. Refresh the vendored copy: `node scripts/export-cli.mjs default-seed`. Run it a second time, which stamps
   `inventory.json` with the source commit, and commit both results. Never edit the copy or `inventory.json` by hand.
3. Run the tests beside what you changed, for example `node --test cli/NAME.test.mjs`.

`node scripts/export-cli.mjs --to-package SEED_ROOT` moves a vendored seed to package mode.

## Releasing

`global/package.json` names the next version. `node scripts/rer-package.mjs --out DIR` builds the package, and
`.github/workflows/rer-release.yml` publishes it from the tag `rer-v<version>`. A build from an untagged commit is
stamped `<version>-dev.g<sha8>`.

## Running a seed

`rer dev` serves a seed and prints `RER_READY` and `RER_OPEN`; `rer dev --stop` ends it. `rer install`, `setup`,
`deploy`, `smoke`, `signin`, `export` and `import` are the lifecycle. Business runs go through `rer business`.
