import { needsLegacyConsent, preflightLegacyConsent } from './legacy-consent.mjs';
import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { rememberRerInvocation } from './shared.mjs';
import './sqlite-notice.mjs';
import {authoringVerbs} from './contract.mjs';
import { parse, help } from './parse.mjs';
import { output } from './output.mjs';
import { invalid, RerError } from './errors.mjs';
import { resolveProject, parsingProfile } from './project.mjs';
import { check, describe, doctorSummary } from './inspect.mjs';
import { selectNodeRuntime } from './node-runtime.mjs';
import { applyRerHome } from './rer-home.mjs';

export async function main(argv, { helpCommand } = {}) {
 rememberRerInvocation();
 // The executable entry points call main() without arguments. Callers supplying
 // their own argv get a status without changing the lifetime of their process.
 const executable = argv === undefined;
 argv ??= process.argv.slice(2);
 if (needsLegacyConsent(argv)) {
  const refusal = await preflightLegacyConsent(argv, process.cwd());
  if (refusal !== undefined) return refusal;
 }
 try { applyRerHome(); } catch (error) { process.stderr.write(`${error.message}\n`); return error.exitCode ?? 1; }
 if (argv[0] === 'rehearse') return (await import('./rehearse.mjs')).rehearseCommand(argv.slice(1));
 if (argv[0] === 'door' && argv[1] === 'clauses') return (await import('./door-clauses.mjs')).doorClausesCommand(argv.slice(2));
 if (argv[0] === 'business') return (await import('./business/command.mjs')).businessCommand(argv.slice(1));
 if (argv[0] === 'companion') return (await import('./companion/command.mjs')).companionCommand(argv.slice(1));
 if (argv[0] === 'agent-grant') return (await import('./agent-grant.mjs')).agentGrantCommand(argv.slice(1));
 // Every runtime a seed's hooks start inherits this: Wrangler and the Cloudflare
 // Vite plugin otherwise serve the Local Explorer, which reads and writes the
 // store without the dev key.
 process.env.X_LOCAL_EXPLORER = 'false';
 let options = { verb: argv[0], json: argv.includes('--json') }, out = output(options);
 try {
  options = parse(argv,process.cwd(),{deferTail:!['size','browser-install'].includes(argv[0]),flags:helpCommand?.flags}); out = output(options);
  if (options.help) return showHelp(options,out,helpCommand);
  if (options.verb === 'browser-install') {
   if (options.forwarded.length) throw invalid('browser-install accepts only the documented flags, without forwarded arguments.');
   return await (await import('./browser-install.mjs')).browserInstallCommand(options, out);
  }
  if (options.verb === 'archive') return (await import('./archive.mjs')).archiveCommand(options.archiveArgs,out);
  if (options.verb === 'listing') return (await import('./listing.mjs')).dispatchListing(options.listingArgs);
  if (options.verb === 'release') return (await import('./release.mjs')).dispatchRelease(options.releaseArgs);
  // rer's own, like release: it reads migrations and statement files, whatever the checkout's profile.
  if (options.verb === 'size') {
   // Building fixtures serves installs: that is heavy work, so it takes verify's job-queue slot.
   if ((await import('./size/grow.mjs')).growthRequested(options)) {
    if (options.noQueue) {const {shared}=await import('./shared.mjs');const {commandPolicy}=await shared('queue.mjs');const policy=await commandPolicy();try{if(!policy.ci)throw invalid('--no-queue requires the original caller CI=true.');}finally{await policy.close();}}
    const bounded = await (await import('./bounded.mjs')).boundedCommand({ root: await realpath(options.cwd), profile: 'independent' }, options, argv, out);
    if (bounded) return bounded.exitCode;
   }
   return await (await import('./size/command.mjs')).sizeCommand(options, out);
  }
  const independent = await parsingProfile(options.cwd)==='independent'&&!['describe','check','doctor'].includes(options.verb);
  options=parse(argv,process.cwd(),{independent,flags:helpCommand?.flags});out=output(options);
  if (options.help) return showHelp(options,out,helpCommand);
  if (executable && process.platform === 'linux' && !options.stop && !options.detach &&
      ['setup', 'dev', 'preview', 'verify'].includes(options.verb)) {
   const result = await (await import('./linux-reaper.mjs')).reapDescendants(argv);
   if (result) return result.exitCode;
  }
  if (!independent && options.forwarded.length) throw invalid('First-party commands accept only the documented flags, without forwarded arguments.');
  let project;
  if (!independent && options.verb === 'import' && options.origin !== undefined && options.target !== 'remote') {
   project = await resolveProject(options.cwd);
   const refusal = await (await import('./import-origin.mjs')).importOriginRefusal(project, options);
   if (refusal) {
    out.error(refusal);
    if (options.json) out.result(false, refusal.exitCode);
    return refusal.exitCode;
   }
  }
  if(options.noQueue){const {shared}=await import('./shared.mjs');const {commandPolicy}=await shared('queue.mjs');const policy=await commandPolicy();try{if(!policy.ci)throw invalid('--no-queue requires the original caller CI=true.');}finally{await policy.close();}}
  // The `rer` launcher gives a checkout pinned to an older rer package this package's fixes for that pin's deploy kit
  // (global/checkout.mjs). Run directly, this dispatcher deploys such a checkout through the pin's own controller, so it
  // adopts the same fixes before the checkout's adapter loads. A CLI vendored into a seed has no launcher.
  if (options.verb === 'deploy') {
   const launcher = new URL('../global/checkout.mjs', import.meta.url);
   if (existsSync(launcher)) await (await import(launcher.href)).adoptPinnedFixes(options.cwd, { deployKit: true });
  }
  if (options.verb === 'verify') {
   const { checkoutProjectHashProblems } = await import('../edition-authoring/project-hashes.mjs');
   const problems = checkoutProjectHashProblems(options.cwd);
   if (problems.length) throw new RerError('invalid_project_hash', problems.join('\n'), 1);
  }
  const runtime = await selectNodeRuntime(options, argv, out);
  if (runtime) return runtime.exitCode;
  if (!independent && Object.hasOwn(authoringVerbs, options.verb)) {
   const result = (await import('./authoring.mjs')).authoringCommand(options);
   if (!options.json) out.human(JSON.stringify(result, null, 2));
   out.result(true, 0, result); return 0;
  }
  project ??= await resolveProject(options.cwd);
  if (project.profile === 'independent' && !['describe', 'check', 'doctor'].includes(options.verb)) options = parse(argv, process.cwd(), { independent: true });
  else if (options.forwarded.length) throw invalid('First-party commands accept only the documented flags, without forwarded arguments.');
  out = output(options);
  if (project.profile === 'first-party') await (await import('./local-run.mjs')).sayEndedRun(project.root);
  // A failed setup repeats these exact arguments in its resume command.
  options.argv = argv;
  if (project.profile === 'first-party') { const refusal = await (await import('./dot-folder-pin.mjs')).dotFolderPinRefusal(project.root, ['setup', 'dev', 'demo'], options.verb); if (refusal) throw refusal; }
  if (project.profile === 'first-party' && options.detach && ['dev','preview'].includes(options.verb)) return await (await import('./detached-server.mjs')).detachedServer(project, options, argv, out);
  if (options.verb === 'describe') { const result = await describe(project); out.human(options.json ? JSON.stringify(result) : JSON.stringify(result, null, 2)); return 0; }
  if (options.verb === 'check') {
   const result = await check(project, options.profile);
   (await import('./placeholder-mark.mjs')).warnPlaceholderMarks(out, options, result.placeholderMarks);
   if (!options.json) for (const clause of result.clauses.filter(c => !c.ok)) out.human(`${clause.id}: ${clause.message}`);
   out.result(result.ok, result.ok ? 0 : 1, { clauses: result.clauses }); return result.ok ? 0 : 1;
  }
  if (options.verb === 'doctor') {
   const result = await (await import('./lifecycle.mjs')).runCommand(project, options, out);
   if (!options.json) out.human(doctorSummary(result));
   out.result(result.ok, result.ok ? 0 : 3, { diagnostics: result }); return result.ok ? 0 : 3;
  }
  // A running app holds the checkout's operation lock; its log is read beside it.
  if (options.verb === 'logs' && project.profile === 'first-party') { await (await import('./server-log.mjs')).serverLog(project, options, out); out.result(true, 0); return 0; }
  // The owner link is printed once to this terminal: never through the logged lifecycle.
  if (options.verb === 'signin') {
   const { signinCommand } = await import('./signin.mjs'), { withOwnerLogin } = await import('./deploy-inputs.mjs');
   out.result(true, 0, await withOwnerLogin(project, options, out, () => signinCommand(project, options, out))); return 0;
  }
  if (options.verb === 'cloudflare') { out.result(true, 0, await (await import('./cloudflare-command.mjs')).cloudflareCommand(project, options, out)); return 0; }
  if (options.verb === 'smoke') {
   const { smokeCommand } = await import('./smoke.mjs'), { withOwnerLogin } = await import('./deploy-inputs.mjs');
   const run = () => smokeCommand(project, options, out), { ok, result } = await (options.local ? run() : withOwnerLogin(project, options, out, run, { needed: false })); out.result(ok, ok ? 0 : 1, result); return ok ? 0 : 1; }
  // A checkout without a declared run site refuses --site before any effect.
  if (options.site) {
   const { checkoutPlaceholderMarks, warnPlaceholderMarks } = await import('./placeholder-mark.mjs');
   warnPlaceholderMarks(out, options, await checkoutPlaceholderMarks(project.root, project.descriptor.project));
   (await import('./site.mjs')).declaredSite(project);
  }
  // A hosted address never exports this computer's copy under its name.
  if (options.verb === 'export' && project.profile === 'first-party') await (await import('./hosted-export.mjs')).refuseHostedExport(project, options);
  if (options.verb === 'deploy' && !options.site && !options.demo && !options.remove && !options.setSecret && !options.unsetSecret && !options.reopenInstallationKey && !options.pair && !options.unpair && !options.business) {
   const { deliveryDeclarationClauses } = await import('./delivery-declarations.mjs');
   const failures = (await deliveryDeclarationClauses(project.root)).filter(clause => !clause.ok);
   if (failures.length) throw new RerError('invalid_deployment_declaration', failures.map(clause => clause.message).join('\n'), 1);
  }
  if (project.profile === 'first-party' && options.verb === 'deploy')
   await (await import('./deploy-answer-preflight.mjs')).requireFirstDeployAnswers(project, options);
  if (project.profile === 'first-party' && options.verb === 'deploy')
   await (await import('./account-name.mjs')).settleAccountName(project, options, out);
  const bounded=await (await import('./bounded.mjs')).boundedCommand(project,options,argv,out);
  if(bounded)return bounded.exitCode;
  if(options.platform==='container' && !['export','import'].includes(options.verb)) { const result = await (await import('./container.mjs')).containerCommand(project,options,out); out.result(true,0,result); return 0; }
  let result;
  if (options.verb === 'reset' && project.profile === 'first-party') result = await (await import('./local.mjs')).reset(project, options, out);
  else result = await (await import('./lifecycle.mjs')).runCommand(project, options, out);
  out.result(true, 0, result); return 0;
 } catch (error) {
  const expected = error instanceof RerError;
  const failure = expected ? error : await unexpectedFailure(error);
  out.error(failure); out.result(false, failure.exitCode, { ...failure.exportDetails, ...(failure.siteDeploy ? {siteDeploy:failure.siteDeploy} : {}), ...(failure.d1Import ? {d1Import:failure.d1Import} : {}), ...(failure.childExitCode === undefined ? {} : { childExitCode: failure.childExitCode, signal: failure.signal }) });
  // The command's finally blocks have run. Allow pending output and cleanup to
  // drain, but give a lingering handle at most three seconds to keep rer alive.
  if (executable && !expected) setTimeout(() => process.exit(failure.exitCode), 3000).unref();
  return failure.exitCode;
 }
}

// A failure rer did not classify keeps its own first line; the hint is the next step.
// A busy machine (a process inspection that never answered) already names its own.
async function unexpectedFailure(error) {
 const {shared}=await import('./shared.mjs');
 if ((await shared('failures.mjs')).isBusyFailure(error)) return new RerError('safety_refusal', String(error.message), 4);
 const message = String(error?.message ?? error).split('\n')[0].trim().slice(0, 300);
 return new RerError('command_failed', `${message || 'Command failed.'}\nUnexpected failure: run the command again, and if it repeats inspect the project operating documentation.`, 1);
}

function showHelp(options,out,command) {
 const usage = help(options.verb, command);
 if(options.json){out.event('help',{usage});out.result(true,0);}else out.human(usage);
 return 0;
}
