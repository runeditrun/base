# Base

To bring existing data into a seed, sign in as the owner and use its import
screen. First step: open this path on the destination app:

```text
/app/import
```

Upload a supported source export, review the plan and its differences, then
approve that exact plan to apply it. Reconcile the result against native data;
use Undo from the same history when needed. Base's reference accepts people JSON
here, not installation `.rer` archives. Editions adopt this same door
with their own supported readers and native adapters.

## Launch for review

When asked to launch, run or review Base, run these two lines from the Base
repository root (the second with the version the first prints) and nothing else; it launches the maintained reference app in
`default-seed`:

```sh
npm view @runeditrun/rer time dist-tags --json | node -e 'const p=JSON.parse(require("fs").readFileSync(0)),t=p.time,l=t[p["dist-tags"].latest];console.log(Object.keys(t).filter(v=>/^\d+\.\d+\.\d+$/.test(v)&&t[v]<=l&&Date.now()-Date.parse(t[v])>=6e5).sort((a,b)=>t[a]<t[b]?-1:1).pop())'
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev --cwd default-seed
```

- It installs and sets up a fresh checkout by itself and prints progress; a
  first launch can take several minutes. Give the shell tool at least 10
  minutes. If the tool times out, run the same command again: it resumes.
- Never run install, setup, reset or deploy for this, and never ask for an
  email, port, password or answers file.
- Give the owner the `RER_READY` address and the `RER_OPEN` link, and ask
  nothing. `RER_OPEN` is a credential: share it only with the owner, in this
  chat.
- Stop the app with `rer dev --stop --cwd default-seed`. If a start is refused,
  the message names the cause and the next command: run that command.

Never install `rer` or change PATH for this. Every `rer` in this file means
`npx -y --cache .rer-home/npm @runeditrun/rer@VERSION`, run from the project folder (Node 22 or later;
with none, that is your first fix), so `rer dev` is that line followed by `dev`.
`VERSION` is one rer version for the whole session: the newest npm has listed for at least
10 minutes (for minutes after each publish, `@latest` can name a version npm cannot install yet).
Print it once with the first line of the launch block and write that number into every
command, as rer's own messages do.
A person who wants a bare `rer` can run `npx -y @runeditrun/rer cli install` themselves.

## Run it locally

Base is the source and authoring repository. The maintained reference app lives
in `default-seed`; a new foundation app becomes runnable after edition
composition. Do not run the seed commands from a family authoring input folder.

To install the maintained reference for a real owner, from the Base repository
root:

```sh
cd default-seed
rer install
rer setup --owner-email you@example.com
rer dev
```

Use the setup prompt instead of `--owner-email` when entering the real owner
mailbox. Open the `RER_OPEN` URL printed by `dev` on this computer; the app opens
signed in as the owner. To sign in as an invited member, run `rer dev --as THEIR_EMAIL`
on the running checkout and open the `RER_OPEN` URL it prints. For a composed
foundation, run the same commands from the runnable edition checkout root.

The other supported operations are:

```sh
rer verify
rer reset --yes
rer deploy
rer describe
```

To back up and restore this installation, use:

```sh
rer export --output exports/installation.rer
rer import --input exports/installation.rer --yes
```

These commands save and restore a supported installation archive. They do not
use the reviewed import door or provide its plan, reconciliation and Undo.
Archive restore requires an empty destination and explicit confirmation. Use
the signed-in import door when bringing records in.
Restored team members need a new invite (the members page shows **Re-invite**);
`RUN-LOCALLY.md` says why.

To prove a deployed tool's mail once, run `rer signin --mail` from the checkout that
deployed it: it asks the tool, through its own sign-in door, for the owner's sign-in
mail and prints the tool's answer (`rer signin` alone prints a one-time link without mail).
To see a deployed tool's signed-in pages yourself, use `rer signin --as operator`: a
one-time link for a member account rer keeps for agents, never the owner, that opens the app
past the owner's first run and leaves the owner's /setup and mailed link untouched (`--as EMAIL`
takes an existing active member). `rer signin` without `--as` or `--mail` is the owner's own
link. If either fails, its message names the Cloudflare call, HTTP status and Cloudflare's
error, or says no Cloudflare answer came and gives the local error.

Stop `dev` with `rer dev --stop` or Ctrl-C before running
`verify` or `build`. Stop `preview` with `rer preview --stop`
before those operations too.

Reset destructively removes the declared local owner, data and generated
settings. Archive restore requires an empty destination and `--yes` confirms the restore.
`describe` is read-only and lists the actual verbs, flags and effects. Managed
`dev` and `preview` servers support `--stop` and `--idle-timeout`; in a
terminal the first invocation stays active while serving (without one,
`rer dev` returns once the app is ready), while compatible repeats reuse the
live server and exit.

## Working in Base

The integration branch is `main`; target it with pull requests and rebase work
onto it after shared changes land. On a clean Ubuntu/Debian Linux machine, run
`bash scripts/agent-bootstrap.sh && pnpm verify` from the repository root. The
bootstrap needs root or passwordless sudo and `/usr/local/bin` on the calling
shell PATH; it installs Node 22.20.0 and pnpm 10.12.4 there for the parent shell,
Python 3 for the operations checks, frozen dependencies in the default shared
pnpm store, workerd from the lockfile, and Chromium in the default shared
Playwright cache plus its system libraries.
`verify` includes the existing foundation and default-seed runtime/browser checks.
Their typechecks use package-local, gitignored `.cache/typecheck.tsbuildinfo`; deleting it forces a full check, while `build` still builds the real Worker and assets.
The Verify workflow runs once per pushed commit (a branch push; the main push and a release tag of the same SHA
reuse it). Its manual `clean_bootstrap` option verifies without restoring caches. CI counts the tests
against the cap in `test-budget.json` (default 200) and fails over it: replace or delete a test before adding one.
The reference prerender preview uses explicit IPv4 loopback so its listener and
fetch URL agree in Linux containers.

Publication checks use system Git and Gitleaks 8.30.1. On macOS or Linux,
run `bash scripts/install-gitleaks.sh` for the checksum-pinned release binary
in `~/.local/bin`; Linux bootstrap uses the same installer in `/usr/local/bin`.
No Git source build or special ref-backend version is required.

Read README.md and the relevant implementation guide. Base maintains a
useful complete starting path and reusable source and tools for editions; a
technical foundation is not a finished product. Current editions own their source,
selected graph, integration and releases. Use edition-authoring/README.md for that
protocol, and follow the composition and publisher guides for their committed-source
workflows. These authoring tools do not regenerate existing edition-owned products.
Beacon and HappyToHelp are edition-owned; do not regenerate them from family source.

Base is an optional convenience path. RER can manage software authored
independently of Base, the maintained seed stack, onboarding, launcher or
exporter. An agent may adapt the software, runtime and provider targets to the
product, provided it declares the supported effects and verifies the applicable
guarantees. No universal hosted compatibility is implied by using RER or this
repository.

Choose boundaries that reduce total implementation, adaptation and maintenance
work. Shared implementations may be substantial and optional, and may live in any
appropriate repository. Deep source, schema, UI and infrastructure changes are
normal. Hooks and configuration do not constrain owners. Agents choose any
integration method, preserving recorded owner requirements, applicable guarantees,
external-effect obligations and applied migration history.

During edition work, identify useful mechanisms and verification cases to roll
into shared implementations. Verify the shared default and a meaningful variation
in real adopting editions; keep a local variant when useful. Do not require all
forks to converge or introduce abstractions without a concrete benefit.

Keep runtime changes separate from documentation claims. Use existing commands
and schemas, preserve historical evidence and source provenance, and report
uncovered guarantees honestly. Follow repository tests appropriate to the change;
passing Base tests does not prove an edition's integrated behavior or deployment.
