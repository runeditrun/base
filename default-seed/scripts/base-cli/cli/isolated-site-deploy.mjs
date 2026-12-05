import { join } from 'node:path';
import { regularBytes } from '../modules/deploy-kit/artifact.mjs';
import { loadAnchors, verifyRelease } from '../modules/release/signature.mjs';
import { protectedControl } from './isolated-deploy-controller-authority.mjs';
import { isolatedRevision } from './isolated-revision.mjs';
import { isolatedBuild } from './isolated-build.mjs';
import { applyIsolatedSite } from './isolated-site-apply.mjs';
import { refuse } from './errors.mjs';

const flags = new Set(['--site','--cwd','--environment','--dry-run','--non-interactive','--json']);
const hex256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export async function isolatedSiteDeploy({root, checkout, controlRoot, options, signal, out}) {
 if (root !== checkout || [...options.supplied].some(flag => !flags.has(flag)))
  throw refuse('Isolated Site deploy requires the repository root and supports only the Site plan or apply.');
 const {control} = await protectedControl(checkout, controlRoot);
 const read = (name, limit) => regularBytes(join(control, name), limit);
 const [targetBytes, eventBytes, anchors, envelope] = await Promise.all([
  read('site-target.json', 16384), read('site-event.json', 4096),
  read('anchors.json', 1024 ** 2), read('release.dsse.json', 65536),
 ]);
 const target = JSON.parse(targetBytes), event = JSON.parse(eventBytes);
 const environment = options.environment ?? 'production';
 // The operator supplies a fresh authenticated job identity and a separately
 // resolved main tip. A checkout's remote, branch name or CI variables cannot grant authority.
 if (event?.ref !== 'refs/heads/main' || event.repository !== target?.repository ||
     !/^[a-f0-9]{40}$/.test(event.sha ?? '') || event.sha !== event.mainSha || event.sha !== target.source?.sha ||
     typeof event.eventName !== 'string' || !event.eventName || event.eventName !== target.eventName ||
     typeof event.jobEnvironment !== 'string' || !event.jobEnvironment || event.jobEnvironment !== target.jobEnvironment ||
     environment !== target.environment)
  throw refuse('The operator job must match the authorized repository, main revision, event and environment.');
 if (!hex256(target.lockSha256) || (target.manifestSha256 !== undefined || !options.dryRun) && !hex256(target.manifestSha256))
  throw refuse('Supply the approved frozen lock and, for apply, the approved Site manifest SHA-256.');
 const source = await isolatedRevision(root);
 if (source.sha !== event.sha || source.tree !== target.source.tree)
  throw refuse('The checkout differs from the operator-approved main revision or tree.');
 const release = await verifyRelease(envelope, await loadAnchors(anchors), {
  expect:{repository:event.repository,project:target.project,publicCommit:source.sha,publicTree:source.tree},
 });
 if (target.offlineDependencies !== undefined && typeof target.offlineDependencies !== 'boolean')
  throw refuse('offlineDependencies in site-target.json must be a boolean.');
 const tarballCache = target.offlineDependencies ? join(control, 'tarballs') : undefined;
 const prepared = await isolatedBuild({root, sourceSha:source.sha, tarballCache,
  expectedSource:{...source,lockSha256:target.lockSha256}, inputs:{site:true,environment}, signal});
 const result = await applyIsolatedSite({prepared, expected:target, control, dryRun:Boolean(options.dryRun), signal});
 if (!options.json) {
  out.human(`Site Worker ${result.site.worker} serves ${result.site.hostnames.join(', ')}.`);
  out.human(`Site manifest SHA-256 ${result.site.manifestSha256} (${result.site.approved ? 'approved' : 'awaiting approval'}).`);
 }
 return {...result, release:{statementSha256:release.statementSha256,version:release.version}, revision:source.sha};
}
