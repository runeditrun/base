import { needsLegacyConsent, preflightLegacyConsent } from '../cli/legacy-consent.mjs';
import { resolve } from 'node:path';
import { rememberRerInvocation, rerInvocation } from '../onboarding/rer-invocation.mjs';
import { humanError } from '../cli/human-error.mjs';
import { checkoutBootstrap, checkoutVerbs } from '../cli/contract.mjs';
import { adoptPinnedFixes, dispatcher, locate, ownEntry, pinnedPackage, unsupportedMessage } from './checkout.mjs';
import { delegate } from './delegate.mjs';
import { localDefaults } from './launch/local-defaults.mjs';
import { handleBrokenPipes } from './output.mjs';
import { repositoryCommands, repositoryHelp } from './cli/repository-contract.mjs';
import { repoArguments } from './cli/repository.mjs';
import { appSignInHelp } from '../cli/app-address.mjs';
import { applyRerHome } from '../cli/rer-home.mjs';
import { miniflareReuseEnv } from '../onboarding/miniflare-reuse.mjs';
import { physicalTempRoot } from './temp-root.mjs';

const help = () => `Usage: ${rerInvocation()} VERB [FLAGS]

  ${rerInvocation()} dev <repo> [--dir DIR]      Clone, install, set up a local owner and start the app.
  ${rerInvocation()} setup <repo> [--dir DIR]    Clone, install and set up, then stop.
  ${rerInvocation()} install <repo> [--dir DIR]  Clone and install dependencies, then stop.
${repositoryHelp}

Inside a project (the nearest OPERATIONS.json at or above this folder, or --cwd DIR),
commands normally run that checkout's own pinned rer: the @runeditrun/rer version its package.json
pins (installed first for commands that run project code when node_modules holds another),
else its vendored scripts/rer.mjs.

  ${rerInvocation()} dev              Launch a first-party checkout with no setup steps: installs dependencies,
                       sets up a local owner and a free port when needed, starts the app and prints
                       RER_READY and a sign-in link. Without a terminal it returns once the app is
                       ready and leaves it running (--detach and --foreground override); allow up
                       to 10 minutes on a first launch, or rerun it to reattach. ${rerInvocation()} dev --stop stops it.
  ${rerInvocation()} rehearse [--cwd DIR] [--ref REF]
                       Rehearse every managed build operation in a two-commit scratch copy.
  ${rerInvocation()} browser-install [--cwd DIR] [--json]
                       Install Playwright chromium and chromium-headless-shell for the checkout's
                       pinned Playwright version into PLAYWRIGHT_BROWSERS_PATH (with GC disabled).
  ${rerInvocation()} run SCRIPT [ARGS]
                       Run a package.json script with the pnpm and Node the checkout pins (rer keeps
                       them off PATH): where a project's docs say pnpm run X, run ${rerInvocation()} run X.
  ${rerInvocation()} pnpm ARGS
                       Run the pnpm the checkout pins, under its Node and with the pnpm store its
                       dependencies link from: a pin update is ${rerInvocation()} pnpm add -D -E @runeditrun/rer@VERSION.
  ${rerInvocation()} run --script FILE [ARGS]
                       Run a downloaded JavaScript file with rer's Node, including its private runtime.
                       Works outside a checkout; FILE is relative to here (or --cwd DIR).
  ${rerInvocation()} clone SEED [DIR]  Clone the catalogue's latest release of a seed (its id, as runeditrun.com lists it)
                       at its tag into ./SEED or DIR (never under rer's private .rer/ or .seed/ folders),
                       check its commit against the catalogue and print the set-up questions ${rerInvocation()} setup asks.
  ${rerInvocation()} list [DIR]       The checkouts in DIR (default: here), newest first, with whether ${rerInvocation()} dev can
                       launch them, whether they are set up, and their running URL. --json for data.
  ${rerInvocation()} join             Connect this computer using a code entered at the hidden prompt.
  ${rerInvocation()} business ...     Set up your business once and share its name, logo and brand colour
                       with apps that support Business. Start with ${rerInvocation()} business connect.
  ${rerInvocation()} companion ...    Pair this computer with a Run Edit Run app and run its change requests here
                       with your own Codex or Claude. ${rerInvocation()} companion --help lists the commands.
  ${rerInvocation()} door ...         The opt-in front door: every checkout at http://NAME.localhost:PORT, started
                       on its first visit and stopped when idle. ${rerInvocation()} door --help for its verbs.
  ${rerInvocation()} cli status       This rer: version, contents digest, install channel, launcher and other rer
                       commands on PATH. --json for data.
  ${rerInvocation()} cli install      Install this package for the current user in your user bin directory.
  ${rerInvocation()} cli path         Show the shell step that makes a bare rer work in new terminals.
  ${rerInvocation()} cli uninstall    Remove the launcher and the install root; ~/.rer is untouched.
  ${rerInvocation()} update           Move to the newest rer npm has listed for 10 minutes (--version X for an exact
                       one), the way it was installed: npx and install.sh installs switch atomically,
                       npm installs run npm.
  ${rerInvocation()} --version        Print this rer's version; inside a checkout, also the version the checkout pins.
  ${rerInvocation()} queue NAME -- COMMAND [ARGS]
                       Run COMMAND once this computer's job queue admits it (heavy package scripts
                       of a checkout that pins the rer package use it).

Checkout verbs: ${Object.keys(checkoutVerbs).join(', ')}, listing. Run ${rerInvocation()} VERB --help in a checkout for its flags.
${appSignInHelp}
`;

export async function main(argv) {
 rememberRerInvocation();
 // rer has one deploy route. A checkout pinned to an older rer reads these settings to take it too.
 if (argv[0] === 'deploy') { process.env.RER_DEPLOY_TRUST = 'operator-trusted'; delete process.env.RER_DEPLOY_CONTROL; delete process.env.RER_DEPLOY_EXPECTED; }
 handleBrokenPipes();
 if (needsLegacyConsent(argv)) {
  const target = locate(argv);
  if (target.profile === 'first-party') {
   const refusal = await preflightLegacyConsent(target.args, target.root);
   if (refusal !== undefined) return refusal;
  }
 }
 physicalTempRoot();
 if (argv[0] === 'join') return (await import('./join/command.mjs')).joinCommand(argv.slice(1));
 // Before anything computes a folder: RER_HOME moves all of rer's state, and
 // the folders of every tool it starts, into the one folder it names.
 try { applyRerHome(); } catch (error) { process.stderr.write(`${error.message}\n`); return error.exitCode ?? 1; }
 // Whatever rer a checkout pins runs Wrangler under this launcher: each `wrangler d1` command it starts keeps one workerd (miniflare-reuse.cjs).
 process.env.NODE_OPTIONS = miniflareReuseEnv(process.env).NODE_OPTIONS;
 const [verb] = argv;
 // Repository launches and checkout pins start their children in the checkout.
 // A restart is pasted in the shell that called the outer launcher.
 if (verb === 'dev' || verb === 'preview') process.env.RER_RESTART_FROM ??= process.cwd();
 const installsFirst = checkoutBootstrap(argv) === 'before';
 if (verb === 'release' && argv[1] === 'candidate') return (await import('../cli/release-candidate.mjs')).candidateCommand(argv.slice(2));
 if (verb === 'rehearse') return (await import('../cli/rehearse.mjs')).rehearseCommand(argv.slice(1));
 if (verb === 'browser-install') {
  if (argv.includes('--help')) return (await import('../cli/main.mjs')).main(argv);
  if (process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH.trim() && process.env.PLAYWRIGHT_BROWSERS_PATH.trim() !== '0') {
   process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(process.cwd(), process.env.PLAYWRIGHT_BROWSERS_PATH.trim());
  }
  const target = locate(argv);
  if (target.root && target.profile !== 'unsupported' && target.profile !== 'refused') {
   if (dispatcher(target.root).mode === 'package' && !(await ownEntry(target.root, target.args))) {
    await delegate(target, target.args);
    return process.exitCode ?? 0;
   }
   const beforeSep = argv.includes('--') ? argv.slice(1, argv.indexOf('--')) : argv.slice(1);
   return (await import('../cli/main.mjs')).main(beforeSep.includes('--cwd') ? target.args : ['browser-install', '--cwd', target.root, ...argv.slice(1)]);
  }
  return (await import('../cli/main.mjs')).main(argv);
 }
 if (verb === '--version' || verb === '-v') return (await import('./version.mjs')).versionCommand(argv);
 if (verb === 'queue' && argv.length === 2 && argv[1] === '--help') {
  process.stdout.write(`Usage: ${rerInvocation()} queue NAME -- COMMAND [ARGS]\nRun COMMAND once this computer's job queue admits it.\n`);
  return 0;
 }
 // Only the zero-setup launch sets this, for its own setup child; an explicit
 // verb never inherits it.
 delete process.env[localDefaults];
 if (verb === 'update') return (await import('./update/command.mjs')).update(argv.slice(1));
 if (verb === 'listing') return (await import('../cli/listing.mjs')).dispatchListing(argv.slice(1));
 if (verb === 'business') {
  const { useDesktopInstaller } = await import('../cli/business/choices.mjs');
  useDesktopInstaller(async (state, self) => (await import('./join/desktop.mjs')).installDesktop(state, self));
  return (await import('../cli/business/command.mjs')).businessCommand(argv.slice(1));
 }
 if (verb === 'companion') return (await import('../cli/companion/command.mjs')).companionCommand(argv.slice(1));
 const notice = await import('./update/notice.mjs');
 if (verb !== 'doctor' && !(verb === 'cli' && argv[1] === 'path') && notice.wantsNotice(argv)) await notice.updateNotice();
 if (!verb || verb === '--help' || verb === '-h' || verb === 'help') { process.stdout.write(help()); return 0; }
 if (verb === 'cli') return (await import('./cli/command.mjs')).cliCommand(argv.slice(1));
 if (verb === 'list') return (await import('./list.mjs')).listCommand(argv.slice(1));
 if (verb === 'clone') return (await import('./cli/clone.mjs')).cloneCommand(argv.slice(1));
 if (verb === 'door' && argv[1] !== 'clauses') return (await import('./door/command.mjs')).doorCommand(argv.slice(1));
 if (verb === 'run') return (await import('./run.mjs')).runScript(argv.slice(1));
 if (verb === 'pnpm') return (await import('./run.mjs')).runPnpm(argv.slice(1));
 if (repositoryCommands[verb] && argv.includes('--help')) {
  const { help } = await import('../cli/parse.mjs');
  process.stdout.write(`${help(verb)}\n${repositoryCommands[verb].usage}\n${repositoryCommands[verb].effects}\n${repositoryHelp}`);
  return 0;
 }
 try {
  const repository = repoArguments(argv);
  if (repository) return await (await import('./cli/repo-command.mjs')).repoCommand(repository);
 } catch (error) {
  process.stderr.write((argv.includes('--json') ? error.message : humanError(error)) + '\n');
  return typeof error.exitCode === 'number' ? error.exitCode : 1;
 }
 const target = locate(argv);
 if (target.profile === 'unsupported') {
  const message = unsupportedMessage(target.root, target.version);
  if (argv.includes('--json')) for (const event of [{ version: 1, verb, event: 'error', code: 'unsupported_operations', message, exitCode: 2 }, { version: 1, verb, event: 'result', ok: false, exitCode: 2 }]) process.stdout.write(JSON.stringify(event) + '\n');
  else process.stderr.write(message + '\n');
  return 2;
 }
 if (verb === 'release' && target.args.includes('--cwd')) {
  try { target.args = ['release', ...(await import('../cli/release.mjs')).releasePaths(target.args.slice(1))]; }
  catch (error) { process.stderr.write(error.message + '\n'); return error.exitCode; }
 }
 const first = target.profile === 'first-party', mode = first ? dispatcher(target.root).mode : undefined;
 let previewOptions;
 if (first) {
  // Carry the effective directories to older dispatchers that used account HOME.
  const { serversDirectory } = await import('./registry.mjs');
  const { jobsDirectory } = await import('../modules/job-queue/config.mjs');
  process.env.RER_SERVERS_DIR = serversDirectory(process.env);
  process.env.RER_JOBS_DIR = jobsDirectory(process.env);
  if ((mode !== 'bundled' || pinnedPackage(target.root)) && verb === 'doctor' && !argv.includes('--help')) {
   const { parse } = await import('../cli/parse.mjs');
   try { parse(target.args, target.root); }
   catch (error) { process.stderr.write((argv.includes('--json') ? error.message : humanError(error)) + '\n'); return error.exitCode ?? 2; }
   const code = await (await import('./browser-runtime.mjs')).browserPreflight(target.root, target.args);
   if (code !== undefined) return code;
  }
  const bootstrap = pinnedPackage(target.root)?.ready === false && installsFirst;
  if ((bootstrap || ['install', 'setup', 'dev', 'preview', 'build', 'verify'].includes(verb)) && !argv.includes('--help') && !argv.includes('--stop')) {
   const { parse } = await import('../cli/parse.mjs');
   // The door's launch marker belongs to launchDev, which consumes it before
   // calling the checkout's public dispatcher. Validate the same public args
   // here, before provisioning the checkout's package manager.
   const publicArgs = verb === 'dev' ? target.args.filter(arg => arg !== '--door-start') : target.args;
   try {
    const options = parse(publicArgs, target.root);
    if (verb === 'preview') previewOptions = options;
   }
   catch (error) {
    const code = error.exitCode ?? 2;
    if (verb === 'smoke' && argv.includes('--json')) for (const event of [{ version: 1, verb, event: 'error', code: error.code ?? 'invalid_invocation', message: error.message, exitCode: code }, { version: 1, verb, event: 'result', ok: false, exitCode: code }]) process.stdout.write(JSON.stringify(event) + '\n');
    else process.stderr.write((argv.includes('--json') ? error.message : humanError(error)) + '\n');
    return code;
   }
   const { ensureProjectPnpm } = await import('../cli/project-pnpm.mjs');
   const { RerError } = await import('../cli/errors.mjs');
   try { await ensureProjectPnpm(target.root, { report: text => process.stderr.write(text + '\n') }); }
   catch (error) {
    if (!(error instanceof RerError)) throw error;
    if (verb === 'smoke' && argv.includes('--json')) for (const event of [{ version: 1, verb, event: 'error', code: error.code ?? 'command_failed', message: error.message, exitCode: error.exitCode }, { version: 1, verb, event: 'result', ok: false, exitCode: error.exitCode }]) process.stdout.write(JSON.stringify(event) + '\n');
    else {
     const message = argv.includes('--json') ? error.message : humanError(error);
     process.stderr.write((verb === 'dev' ? `Dev startup failed during install.\n${message}` : message) + '\n');
    }
    return error.exitCode;
   }
  }
 }
 if (verb === 'queue') {
  const [, name, separator, command] = argv;
  if (!name || separator !== '--' || !command) { process.stderr.write(`Usage: ${rerInvocation()} queue NAME -- COMMAND [ARGS]\n`); return 2; }
  if (mode === 'package') { await adoptPinnedFixes(target.root); return delegate(target, target.args); }
  return (await import('../onboarding/queued-entry.mjs')).queuedCommandLine(argv.slice(1));
 }
 // A checkout that pins its own rer package normally runs it, launching included.
 // Until node_modules holds the pinned version (a fresh clone, or a pulled pin
 // change), a command that runs project code installs it with the frozen lockfile and then
 // runs the verb with the pinned dependencies; zero-setup launch installs them first.
 // Verbs started at once share one install, and one whose pin already looks
 // installed waits for an install still running.
 const pinned = first && mode !== 'package' ? pinnedPackage(target.root) : undefined;
 if (pinned && !pinned.ready && !argv.includes('--help') && installsFirst) {
  const { installPinned } = await import('./launch/install-pinned.mjs'), { LaunchFailure } = await import('./launch/failure.mjs');
  try { await installPinned(target.root); }
  catch (failure) {
   if (!(failure instanceof LaunchFailure)) throw failure;
   // A --json caller gets the failed step as data, as the checkout's own verbs report it.
   if (failure.event && target.args.includes('--json')) for (const event of [{ ...failure.event, verb }, { version: 1, verb, event: 'result', ok: false, exitCode: failure.exitCode }]) process.stdout.write(JSON.stringify(event) + '\n');
   else process.stderr.write(humanError(failure, { retry: `${rerInvocation()} ${verb} --cwd '${target.root.replaceAll("'", "'\\''")}'` }) + '\n');
   return failure.exitCode;
  }
 }
 if (mode === 'package' && installsFirst) await (await import('./launch/install-pinned.mjs')).settledPin(target.root);
 // Every verb on an older pinned package, run here or in its own launcher.
 if (first && !argv.includes('--help')) await adoptPinnedFixes(target.root, { deployKit: verb === 'deploy', dev: verb === 'dev' && !argv.includes('--stop') });
 // Prepare the checkout's pinned browser before handing preview to an older launcher.
 if (previewOptions && !previewOptions.help && previewOptions.platform !== 'container') {
  await (await import('../cli/preview-chromium.mjs')).reusePreviewChromium(target.root);
 }
 if (verb === 'describe' && !argv.includes('--help')) return (await import('./cli/describe.mjs')).describeCommand(target);
 if (first && dispatcher(target.root).mode !== 'bundled' && verb === 'verify' && !argv.includes('--help') && !argv.includes('--site')) {
  const code = await (await import('./browser-runtime.mjs')).browserPreflight(target.root, target.args);
  if (code !== undefined) return code;
 }
 if (first && ['setup', 'dev'].includes(verb) && !argv.some(arg => ['--help', '-h', '--stop', '--demo'].includes(arg))) {
  await (await import('../cli/business/carry.mjs')).refreshCheckout(target.root);
 }
 // Every pin's dev, a pinned package's own launcher included, starts on a
 // settled saved port: --port N moves the checkout, a busy port says how to.
 if (first && verb === 'dev' && pinnedPackage(target.root)?.ready !== false && !argv.some(arg => ['--help', '-h', '--stop', '--demo', '--door', '--direct', '--door-start'].includes(arg))) {
  const { settleSavedPort } = await import('./launch/saved-port.mjs'), { LaunchFailure } = await import('./launch/failure.mjs');
  try { await settleSavedPort(target.root, target.args.slice(1), { note: message => process.stderr.write(`rer dev: ${message}\n`) }); }
  catch (failure) {
   if (!(failure instanceof LaunchFailure)) throw failure;
   if (target.args.includes('--json')) for (const event of [{ version: 1, verb, event: 'error', code: failure.exitCode === 4 ? 'safety_refusal' : 'launch_failed', message: failure.message, exitCode: failure.exitCode }, { version: 1, verb, event: 'result', ok: false, exitCode: failure.exitCode }]) process.stdout.write(JSON.stringify(event) + '\n');
   else process.stderr.write(humanError(failure, { retry: `${rerInvocation()} dev --cwd '${target.root.replaceAll("'", "'\\''")}'` }) + '\n');
   return failure.exitCode;
  }
 }
 // A detached `dev --as` on a pin whose own --as link the app's page may not read.
 if (first && verb === 'dev' && target.args.includes('--as') && !target.args.some(arg => ['--help', '-h', '--stop', '--foreground', '--door-start'].includes(arg)) && (target.args.includes('--detach') || !process.stdout.isTTY)) {
  const { personaBlindPin, devAsOnPin } = await import('./launch/persona-pin.mjs');
  if (await personaBlindPin(target.root)) return devAsOnPin(target);
 }
 if (verb === 'dev' && mode && mode !== 'package' && !argv.includes('--help')) return (await import('./launch/dev.mjs')).launchDev(target);
 if (verb === 'dev' && mode === 'package' && !argv.some(arg => ['--help', '-h', '--stop'].includes(arg))) {
  return (await import('./launch/steps.mjs')).runLauncher(dispatcher(target.root).launcher, target.args, target);
 }
 // Every other server start or queued job on a vendored pin gets the person
 // defaults too (a pinned package applies its own).
 if (mode === 'vendored') {
  const { personEnvironment, personVerbs, pinPolicy } = await import('./launch/capacity.mjs');
  if (personVerbs.has(verb)) Object.assign(process.env, personEnvironment(process.env, target.args, await pinPolicy(target.root, mode)));
 }
 await delegate(target, target.args);
}
