import { deployPermissions } from './deploy-needs.mjs';
import { keptSecrets, savedSecretsFile } from './deploy-secrets.mjs';

// The required secrets rer supplies itself on this deploy, and from where, so a
// person or agent reading the plan never makes one by hand (deploy-inputs.mjs):
// the setup answers (the owner's email and saved company fields, or --answers),
// a generated value kept in .rer/deploy/<environment>.secrets.env and reused, or
// the one-time owner setup token, generated fresh and retired after the claim.
// `supplied` is what deployEnvironment filled this run; a value the person gave
// in the environment or --env-file is theirs, except a generated one: rer makes
// that itself, so the plan still names rer.
export function rerSuppliedSecrets({ declaration, setupManifest, supplied, environment }) {
 const sources = new Map(), kept = keptSecrets(declaration, setupManifest).map(item => item.binding);
 const token = setupManifest?.steps?.find(step => step.type === 'owner-claim')?.tokenField ?? 'SETUP_TOKEN';
 const generated = new Set((setupManifest?.fields ?? []).filter(field => field.kind === 'secret' && field.generate).map(field => field.name));
 for (const item of Array.isArray(declaration?.secrets) ? declaration.secrets : []) {
  const binding = item?.binding;
  if (typeof binding !== 'string' || item.optional) continue;
  if (kept.includes(binding)) sources.set(binding, { source: 'generated-kept', from: `generated once, kept in ${savedSecretsFile(environment)}` });
  else if (generated.has(binding)) sources.set(binding, { source: 'generated-once', from: binding === token ? 'generated fresh for this deploy, retired after the owner claims the app' : 'generated fresh for this deploy' });
  else if (supplied.includes(binding)) sources.set(binding, { source: 'setup-answers', from: 'from your setup answers' });
 }
 return sources;
}

// The plan's secrets, each required one rer supplies marked with its source.
export function withSecretSources(plan, sources) {
 const secrets = plan.secrets.map(item => sources.has(item.binding) ? { ...item, suppliedByRer: sources.get(item.binding) } : item);
 const rer = secrets.filter(item => item.suppliedByRer).map(item => item.binding);
 return { ...plan, secrets, ...(rer.length ? { secretsNote: `rer supplies ${rer.join(', ')} itself; do not put these in --env-file.` } : {}) };
}

// An offline plan knows the declared migrations, never which ones the hosted
// databases have applied. Keep that distinction in the human summary.
export function deployPlanLines(plan, declaration) {
 const lines = ['Would deploy (the Worker named above):'];
 if (plan.workersPaidLimits) lines.push(`  CPU limit: ${plan.workersPaidLimits.cpu_ms} ms on Workers Paid (account plan checked on deploy).`);
 for (const database of plan.d1) lines.push(`  D1 database: ${database.name} (${database.migrations.length} declared migration${database.migrations.length === 1 ? '' : 's'})`);
 if (!plan.d1.length) lines.push('  D1 databases: none');
 for (const [kind, label] of [['r2', 'R2 storage'], ['kv', 'KV storage'], ['queues', 'Queue'], ['services', 'Worker service']]) {
  for (const item of plan[kind]) lines.push(`  ${label}: ${item.name ?? item.service}`);
 }
 for (const name of plan.send_email ?? []) lines.push(`  Email Sending binding: ${name}`);
 if (plan.durableObjects.length) lines.push(`  Durable Objects: ${plan.durableObjects.length}`);
 const yours = plan.secrets.filter(item => !item.optional && !item.suppliedByRer).map(item => item.binding);
 const rer = plan.secrets.filter(item => item.suppliedByRer);
 lines.push(`  Secret inputs: ${yours.length} required${yours.length ? ` (${yours.join(', ')})` : ''}, ${plan.secrets.filter(item => item.optional).length} optional`);
 if (rer.length) {
  lines.push(`  Supplied by rer, so do not put these in --env-file:`);
  const groups = new Map();
  for (const item of rer) groups.set(item.suppliedByRer.from, [...groups.get(item.suppliedByRer.from) ?? [], item.binding]);
  // "NAME (source)", never "NAME: source": output redaction reads KEY: or TOKEN: as a value that follows.
  for (const [from, names] of groups) lines.push(`    ${names.join(', ')} (${from})`);
 }
 lines.push(`  Public settings: ${plan.vars.length}; scheduled triggers: ${plan.crons.length}`);
 lines.push(`  Cloudflare token permissions: ${deployPermissions(declaration).join(', ')}`);
 lines.push('  Pending migrations: unknown until the hosted databases are checked.');
 return lines;
}

export function removalPlanLines(resources) {
 const labels = {
  worker: 'Worker', d1: 'D1 database', r2: 'R2 bucket and its contents', kv: 'KV namespace',
  queues: 'Queue', cron: 'Cron Trigger', 'queue-consumer': 'Queue consumer', 'durable-object': 'Durable Object namespace',
 };
 const notes = {
  residual: ' — still listed while the recorded Worker is absent. Deletion is unconfirmed.',
  unsupported: ' — automatic removal is unsupported. Cloudflare deletes by name and cannot require the recorded identity.',
 };
 const entries = resources.map(({ kind, name, id, status }) => `  ${labels[kind]}: ${name}${id ? ` (${id})` : ''}${notes[status] ?? ''}`);
 return ['Cloudflare removal inventory (no changes made):', ...(entries.length ? entries : ['  No recorded resources are still present.'])];
}
