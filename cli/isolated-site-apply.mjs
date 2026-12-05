import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { MAX_ARTIFACT, assetType } from '../modules/deploy-kit/artifact.mjs';
import { deployDiagnostic, providerFailure } from '../modules/deploy-kit/diagnostics.mjs';
import { cloudflare } from '../modules/deploy-kit/provider.mjs';
import { SITE_WORKER, siteDeploy, siteFingerprint, sitePlan, siteReadbackSummary } from '../modules/deploy-kit/site.mjs';
import { uploadMinKBps } from '../modules/deploy-kit/upload-timeout.mjs';
import { hash, hexId, localPath } from '../modules/deploy-kit/validation.mjs';
import { missing, refuse, RerError } from './errors.mjs';
import { shared } from './shared.mjs';

const gitId = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const staticFileLimit = 25 * 1024 * 1024;
const reserved = /^(?:wrangler\.(?:json|jsonc|toml)|_worker\.js|_routes\.json|_headers|_redirects|.*\.(?:sql|rer|db|sqlite|sqlite3|env|map))$/i;
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
 && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

function staticFiles(entries) {
 if (!Array.isArray(entries) || entries.length < 1 || entries.length > 10000)
  throw refuse('The prepared Site must contain a bounded inventory of static files.');
 const names = new Set();
 let total = 0;
 const files = entries.map(item => {
  if (!exact(item, ['path', 'content'])) throw refuse('Each prepared Site asset must contain only a path and base64 content.');
  const {path, content} = item;
  try { localPath(path); } catch { throw refuse('A prepared Site asset has an invalid path.'); }
  if (path.length > 4096 || /[%?#\x7f-\x9f]/.test(path) || !path.isWellFormed() || path.split('/').some(part => part.startsWith('.'))
      || reserved.test(path.split('/').at(-1)) || names.has(path)) throw refuse('Prepared Site asset paths must be unique, public static paths.');
  names.add(path);
  if (typeof content !== 'string' || content.length > 4 * Math.ceil(staticFileLimit / 3))
   throw refuse('A prepared Site asset exceeds the file limit or lacks base64 content.');
  const bytes = Buffer.from(content, 'base64');
  total += bytes.length;
  if (bytes.length > staticFileLimit || total > MAX_ARTIFACT || bytes.toString('base64') !== content)
   throw refuse('Prepared Site bytes exceed the asset limits or have an invalid base64 encoding.');
  return {path, base64:content, sha256:hash(bytes), size:bytes.length};
 });
 if (!names.has('index.html') || !names.has('run') && !names.has('run.html') && !names.has('run/index.html')) throw refuse('The prepared Site must include its homepage and Run page.');
 return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

// The guest supplies JSON only. Construct the Worker and its complete publication plan in
// the installed controller. The assets label satisfies sitePlan's interface and is never read.
function inspect(prepared, expected) {
 if (!exact(prepared, ['source','lockSha256','project','environment','compatibilityDate','domain','files']) || !exact(prepared.source, ['sha','tree']))
  throw refuse('The isolated preparation must return only the static Site contract.');
 const {source, lockSha256, project, environment, compatibilityDate, domain} = prepared;
 if (!gitId(source.sha) || !gitId(source.tree) || !isDeepStrictEqual(expected?.source, source) || !sha256(lockSha256) || lockSha256 !== expected.lockSha256)
  throw refuse('The prepared Site source commit, tree or dependency lock differs from the operator approval.');
 if (!hexId(expected.accountId) || project !== expected.project || environment !== expected.environment || compatibilityDate !== expected.compatibilityDate)
  throw refuse('The prepared Site target differs from the operator approval.');
 let plan;
 try { plan = sitePlan({project, environment, compatibilityDate, declaration:{version:1, domain}, assets:'/'}); }
 catch { throw refuse('The prepared Site declares an invalid static deployment target.'); }
 if (expected.worker !== plan.worker || !isDeepStrictEqual(expected.hostnames, plan.hostnames))
  throw refuse('The prepared Site Worker or hostnames differ from the operator approval.');
 const files = staticFiles(prepared.files);
 const {assets, ...publication} = plan;
 const manifest = {
  version:1, kind:'rer-isolated-static-site', source:{sha:source.sha, tree:source.tree}, lockSha256, project, environment,
  plan:{...publication, accountIdSha256:hash(expected.accountId), moduleSha256:hash(SITE_WORKER)},
  files:files.map(({path, sha256, size}) => ({path, sha256, size, type:assetType(path)})),
 };
 const manifestSha256 = hash(manifest);
 const approved = expected.manifestSha256 !== undefined;
 if (approved && (!sha256(expected.manifestSha256) || expected.manifestSha256 !== manifestSha256))
  throw refuse('The prepared Site manifest digest differs from the independent operator approval.');
 return {plan, files, site:{...publication, files:files.length, fingerprint:siteFingerprint(plan, files), manifestSha256, approved, manifest}};
}

/** The caller authenticates expected and control outside the source checkout before prepare. */
export async function applyIsolatedSite({prepared, expected, control, dryRun, signal, env = process.env, fetch}) {
 if (typeof dryRun !== 'boolean') throw refuse('Select a dry run or an approved Site publication.');
 signal?.throwIfAborted();
 const {plan, files, site} = inspect(prepared, expected);
 if (dryRun) return {dryRun:true, deployed:false, site};
 if (!site.approved) throw refuse('Record an independently approved Site manifest digest before publishing.');
 if (typeof control !== 'string' || !isAbsolute(control)) throw refuse('The Site receipt requires an external operator control directory.');
 const accountId = env.CLOUDFLARE_ACCOUNT_ID, token = env.CLOUDFLARE_API_TOKEN;
 if (!accountId || !token?.trim()) throw missing('Supply CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to publish the Site.');
 if (accountId !== expected.accountId) throw refuse('The Cloudflare account differs from the operator-approved Site account.');
 try {
  const api = cloudflare({accountId, token, fetch, settleLists:true, minUploadKBps:uploadMinKBps(env), requestSignal:() => signal});
  const receiptPath = join(control, '.rer', 'deploy', `site-${expected.environment}.json`);
  const result = await siteDeploy({api, plan, files, receiptPath, readiness:{signal}});
  return {dryRun:false, deployed:true, origin:result.origin, site};
 } catch (error) {
  signal?.throwIfAborted();
  const {createRedaction} = await shared('redaction.mjs');
  const redaction = createRedaction();
  redaction.addSecrets([accountId, token]);
  const diagnostic = deployDiagnostic(error, redaction.redact);
  const reason = providerFailure(error, redaction.redact) ?? (/^[a-z0-9-]{1,80}$/.test(error.message) ? error.message : 'site-deploy-failed');
  throw new RerError('deploy_refused', redaction.redact(`Site publication stopped. ${reason}.${siteReadbackSummary(error)}`), 1,
   {cause:error, step:diagnostic?.step, ...(diagnostic ? {siteDeploy:diagnostic} : {})});
 }
}
