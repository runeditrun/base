import { rerInvocation } from './shared.mjs';
import { heldDeployments } from './deployment-record.mjs';
import { invalid } from './errors.mjs';
import { hostedExportCommand } from './hosted-export-command.mjs';
import { remoteEnvironment } from './remote-environment.mjs';

/** The one way to export a hosted D1 database: Wrangler's own command, as argv. */
export const hostedDatabaseExport = (name, output = `exports/${name}.sql`) => ['npx', 'wrangler', 'd1', 'export', name, '--remote', '--output', output];

// Without an explicit hosted implementation, refuse before any effect rather
// than save the local copy under the hosted install's name. Local portability
// writes snapshot tables into the database it reads; it cannot read a live one.
export async function refuseHostedExport(project, options) {
 if (options.origin === undefined && options.target !== 'remote') return;
 if (options.target === 'remote' && project.adapter?.portability?.hostedExport !== undefined) {
  await hostedExportCommand(project.root, project.adapter.portability.hostedExport);
  await remoteEnvironment(project, options);
  return;
 }
 if (project.adapter?.portability?.remote === true) {
  if (options.target === 'remote') { await remoteEnvironment(project, options); return; }
  throw invalid(`--origin ${new URL(options.origin).origin} names the hosted tool. Add --target remote to export it, or drop --origin to export the local copy. Nothing was exported.`);
 }
 const origin = options.origin === undefined ? undefined : new URL(options.origin).origin;
 const held = await heldDeployments(project.root);
 const matched = held.filter(({ environment, record }) => options.environment !== undefined ? environment === options.environment : origin !== undefined && record.receipt?.origin === origin);
 const named = (matched.length ? matched : held).map(({ record }) => ({ databases: Object.keys(record.owned?.d1 ?? {}), buckets: Object.keys(record.owned?.r2 ?? {}) }));
 const databases = named.flatMap(item => item.databases), buckets = named.flatMap(item => item.buckets);
 const exports = (databases.length ? databases : ['DATABASE']).map(name => `  ${hostedDatabaseExport(name, name === 'DATABASE' ? 'exports/hosted.sql' : undefined).join(' ')}`);
 throw invalid([
  `This exports the local copy. rer cannot export the hosted install${origin ? ` at ${origin}` : ''} yet, so nothing was exported. Keep the hosted install until you have saved its data.`,
  `To export the hosted install's database, run this from this checkout with the Cloudflare credentials that deployed it (CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in the environment, or add --env-file FILE):`,
  '  mkdir -p exports && chmod 700 exports',
  ...exports,
  'While Cloudflare copies a database, the tool answers no visits. Cloudflare does not export a database that has full-text search tables.',
  ...(databases.length ? [] : ['  (npx wrangler d1 list names the hosted databases.)']),
  ...(buckets.length ? [`Files the hosted install keeps in R2 (${buckets.join(', ')}) are not in that export.`] : []),
  `To export the local copy, run: ${rerInvocation()} export --output exports/local.rer`,
 ].join('\n'));
}
