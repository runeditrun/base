import { randomBytes } from 'node:crypto';
import { rerInvocation } from './shared.mjs';
import { declarationFor } from './deploy-command.mjs';
import { deployedTarget } from './deployed-target.mjs';
import { deployEntryPaths, checkHostedEntry } from './deploy-entry.mjs';
import { smokeDeclaration } from './smoke-declaration.mjs';
import { runSmokeSteps } from './smoke-steps.mjs';
import { smokeSession } from './smoke-session.mjs';
import { smokeMail } from './smoke-mail.mjs';
import { refuse } from './errors.mjs';
import { waitHealth } from '../modules/deploy-kit/health-request.mjs';
import { SMOKE_EMAIL } from '../modules/deploy-kit/smoke-account.mjs';

// rer smoke: seconds of proof on a deployed copy. Every seed gets the generic checks
// (/health answers with the deployed commit; each signed-out entry answers without a
// server error and, given --company-name, shows that name); then the core job the
// seed declares in OPERATIONS.json smoke runs through its own routes, on a TEST
// record that its cleanup removes. Returns { ok, result } for the caller to report.
export async function smokeCommand(project, options, out, { fetch = globalThis.fetch, genericChecks = true } = {}) {
 if (project.profile !== 'first-party' || typeof project.adapter?.deploy !== 'function') throw refuse(`${rerInvocation()} smoke needs a seed with an owner-account deploy declaration.`);
 const environment = options.environment ?? 'production';
 const { root, adapter } = project;
 const { path, value: declaration } = await declarationFor(root, adapter, options);
 if (options.local) {
  const { localSmoke } = await import('./smoke-local.mjs');
  return localSmoke(project, options, path, target => runSmoke(project, options, out, { ...target, declaration, genericChecks: true }));
 }
 const { origin, receipt } = await deployedTarget(root, options, declaration, environment, 'smoke');
 return runSmoke(project, options, out, { origin, receipt, declaration, fetch, genericChecks });
}

async function runSmoke(project, options, out, { origin, receipt, declaration, fetch, genericChecks, local }) {
 const { root, adapter, setupManifest } = project;
 const started = performance.now(), environment = local ? 'local' : options.environment ?? 'production';
 const smoke = smokeDeclaration(project.descriptor);
 const say = line => { if (!options.json) out.human(line); };
 say(`Smoke of the ${local ? 'isolated local Worker' : environment + ' deployment'} at ${origin}`);
 const checks = [];
 const check = async (name, body) => {
  const at = performance.now();
  let item;
  try { item = { name, ok: true, ...await body() }; }
  catch (error) { item = { name, ok: false, detail: String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 400) }; }
  item.seconds = seconds(at);
  checks.push(item);
  say(`${item.ok ? (item.ran === false ? 'NOT RUN' : 'PASS') : 'FAIL'} ${name}: ${item.detail}`);
  return item;
 };

 if (genericChecks) {
  await check('health', async () => {
   try { await waitHealth({ origin, receipt, expected: { sourceSha: receipt.source.sha, fingerprint: receipt.fingerprint }, request: fetch, timeoutMs: 10000, totalMs: 15000, single: true }); }
   catch (error) { throw new Error(`/health ${health(error)}; it should answer ok with commit ${receipt.source.sha.slice(0, 12)}`); }
   const version = await healthVersion(origin, fetch);
   return { commit: receipt.source.sha, ...(version ? { version } : {}), detail: `/health answers ok with the ${local ? 'fixture' : 'deployed'} commit ${receipt.source.sha.slice(0, 12)}${version ? ` and version ${version}` : ' (it names no version)'}` };
  });
  const paths = await deployEntryPaths({ root, declaration, adapter, setupManifest });
  const pages = new Map();
  await check('signed-out entry', async () => {
   await checkHostedEntry({ origin, paths, options: { ...options, environment }, pages, verb: 'smoke', fetch });
   return { paths, detail: `${paths.map(path => `${path} ${pages.get(path)?.status ?? 'answered'}`).join(', ')}, no server error` };
  });
  if (options.companyName === undefined) await check('company name', async () => ({ ran: false, detail: `not checked: pass --company-name NAME to check that the signed-out entry shows it` }));
  else await check('company name', async () => {
   const page = pages.get(paths[0]);
   if (!page) throw new Error(`the signed-out entry ${paths[0]} could not be read`);
   if (!visibleText(page.text).includes(options.companyName.trim())) throw new Error(`${page.url} (HTTP ${page.status}) does not show "${options.companyName.trim()}"`);
   return { page: page.url, detail: `${page.url} shows "${options.companyName.trim()}"` };
  });
  const failed = checks.find(item => !item.ok);
  await check('owner mail', () => !failed ? smokeMail({ project, options, declaration, environment, origin, receipt, fetch, local })
   : { ran: false, detail: `mail was skipped because the required ${failed.name} check failed` });
 }

 let steps;
 const missingSmoke = !smoke && !checks.some(item => item.ran !== false);
 if (!smoke) {
  say(missingSmoke
   ? `FAIL core job: this seed declares no smoke (OPERATIONS.json smoke) and no generic checks applied.`
   : `NOT DECLARED core job: this seed declares no smoke (OPERATIONS.json smoke), so only the generic checks ran.`);
 } else steps = await coreJob({ project, options, environment, origin, smoke, fetch, local, say });

 if (local) await check('local recorder', async () => local.verifyRecorder(checks.find(item => item.name === 'owner mail')));
 const ran = [...checks.filter(item => item.ran !== false).map(item => item.name), ...(smoke ? ['core job'] : [])];
 const ok = checks.every(item => item.ok) && (steps?.ok ?? !missingSmoke);
 const notRun = checks.filter(item => item.ran === false).map(item => item.name);
 const result = { environment, origin, commit: receipt.source.sha, ok, seconds: seconds(started), ran, checks,
  coreJob: smoke
   ? { declared: true, job: smoke.job, ...steps }
   : { declared: false, ran: false, ...(missingSmoke ? { ok: false, detail: 'this seed declares no smoke (OPERATIONS.json smoke) and no generic checks applied' } : { detail: 'this seed declares no smoke (OPERATIONS.json smoke), so only the generic checks ran' }) } };
 say(`${!ok ? 'Smoke FAILED' : notRun.length ? `Smoke had no failures but did not run ${notRun.join(' or ')}` : 'Smoke passed'} in ${result.seconds} s (ran: ${ran.length ? ran.join(', ') : 'none'}).${steps?.created?.length ? ` Created ${steps.created.join('; ')}; removed ${steps.removed.length ? steps.removed.join('; ') : 'nothing'}.` : ''}${steps?.left?.length ? ` LEFT IN PLACE: ${steps.left.join('; ')}.` : ''}`);
 return { ok, result };
}

async function coreJob({ project, options, environment, origin, smoke, fetch, local, say }) {
 const run = randomBytes(4).toString('hex');
 say(`Core job (${smoke.as}): ${smoke.job}`);
 const signedIn = [smoke.as, ...[...smoke.steps, ...(smoke.cleanup ?? [])].map(step => step.as)].includes('signed-in');
 let session, closing;
 // Ctrl-C or a stop signal, from here on, ends the steps; cleanup and the account's close still run.
 // A second one stops at once.
 const interrupt = new AbortController(), stop = () => interrupt.abort();
 process.once('SIGINT', stop); process.once('SIGTERM', stop);
 let outcome, interrupted;
 try {
  if (signedIn) {
   try { session = await smokeSession(project, { ...options, environment }, origin, { fetch, local, notice: say }); }
   catch (error) {
    const detail = `rer's smoke account could not sign in: ${String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 500)}`;
    say(`FAIL sign-in: ${detail}`);
    const left = error?.smokeClosed === false ? [`rer's smoke account ${SMOKE_EMAIL} may still be ACTIVE`] : [];
    return { ok: false, as: smoke.as, run, session: { ok: false, detail, ...(error?.smokeClosed === undefined ? {} : { closed: error.smokeClosed }) }, steps: [], cleanup: [], created: [], removed: [], left };
   }
   say(`PASS sign-in: ${session.member} (role ${session.role}), rer's smoke account${session.created ? ', added on this first run; it stays in the team list, inactive between runs' : session.reopened ? ', reopened for this run' : ''}`);
   if (session.wasActive) say(`NOTE: rer's smoke account was already active (left so by a run that did not finish, or reactivated by an owner); this run closes it.`);
  }
  try { outcome = await runSmokeSteps({ smoke, origin, run, session, fetch, signal: interrupt.signal }); }
  finally {
   interrupted = outcome ? Boolean(outcome.interrupted) : interrupt.signal.aborted;
   if (session) closing = await session.close();
  }
 } finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
 for (const step of [...outcome.steps, ...outcome.cleanup]) say(`${step.ok ? (step.ran ? 'PASS' : 'NOT RUN') : (step.ran === false ? 'NOT RUN' : 'FAIL')} ${step.name}${step.request ? ` (${step.request}${step.ran ? `, ${step.seconds} s` : ''})` : ''}: ${step.detail}`);
 const left = [...outcome.left];
 if (session) {
  say(`${closing.closed ? 'PASS' : 'FAIL'} smoke account: ${closing.note}.`);
  if (!closing.closed) left.push(`rer's smoke account ${session.member} may still be ACTIVE`);
 }
 if (interrupted) say('INTERRUPTED: the remaining steps were not run; cleanup ran.');
 return { as: smoke.as, run, ...(session ? { session: { member: session.member, role: session.role, created: session.created, reopened: session.reopened, wasActive: session.wasActive, closed: closing.closed, ended: closing.note } } : {}),
  ...outcome, ok: outcome.ok && (!session || closing.closed) && !interrupted, left, ...(interrupted ? { interrupted: true } : {}) };
}

// The released version /health names (display only; identity is the commit and fingerprint checked above):
// `version` (Base's deploymentHealth), else the older release.version or buildVersion.
async function healthVersion(origin, fetch) {
 try {
  const body = await (await fetch(new URL('/health', origin), { redirect: 'manual', headers: { accept: 'application/json', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(10000) })).json();
  const version = [body?.version, body?.release?.version, body?.buildVersion].find(value => typeof value === 'string' && /^[0-9A-Za-z.+-]{1,64}$/.test(value));
  return version;
 } catch { return undefined; }
}

const seconds = from => Math.round((performance.now() - from) / 10) / 100;
const health = error => error?.attempts?.length ? (({ status, errorClass }) => status === null ? 'did not answer' : `answered HTTP ${status}${errorClass === 'health-identity-mismatch' ? ' for another deployment' : errorClass ? ` (${errorClass})` : ''}`)(error.attempts.at(-1)) : 'could not be read';
// The words a person sees: markup dropped, the common entities read back.
const visibleText = html => html.replace(/<head[\s>][\s\S]*?<\/head>/i, ' ').replace(/<(script|style|template)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
 .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' })[name]).replace(/\s+/g, ' ');
