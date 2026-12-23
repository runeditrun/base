import { rerInvocation, shared } from './shared.mjs';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { request as httpRequest } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { dirname, join, resolve, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withMailInputs } from '../modules/deploy-kit/mail-inputs.mjs';
import { RUN_WORKER_FIRST } from '../modules/deploy-kit/render.mjs';
import { publicAssetPaths } from '../modules/deploy-kit/artifact.mjs';
import { migrate } from '../modules/container/migrations.mjs';
import { readMigrationRewrites, withRewrites } from '../modules/deploy-kit/migrations.mjs';
import { RerError } from './errors.mjs';
import { hostedMailCredentials } from './hosted-mail.mjs';
import { deliveryDeclarationSources } from './delivery-declarations.mjs';
import { collectMigrations, sourcePath } from '../modules/delivery-producer/migrations.mjs';
import { registerHistoryInstallation, preparationDatabase } from './agent-history-database.mjs';
import { verificationRpc } from './agent-rpc.mjs';
import { hostedOrigins } from './hosted-hosts.mjs';
import { preparationProducers } from './hosted-queue-producers.mjs';
import { FixtureDatabaseError } from '../modules/agent-door/conformance/fixtures.mjs';
import { meterModule } from './size/meter.mjs';

// Serve the production build the way rer deploy hosts it (assets behind the
// Worker, deploy identity bound, a public https origin) on loopback, with no
// network or account. The ingress hands the app the hosted URL and Host.
export const HOSTED_ORIGIN = 'https://rer-hosted-check.invalid';
const ingress = `export default {fetch(request,env){const url=new URL(request.headers.get('x-rer-original-url')),headers=new Headers(request.headers);headers.delete('x-rer-original-url');headers.set('host',url.host);return env.APP.fetch(new Request(url,{method:request.method,headers,redirect:'manual',...(!['GET','HEAD'].includes(request.method)?{body:request.body}:{})}))}}`;
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const optional = path => read(path).catch(error => { if (error.code === 'ENOENT') return {}; throw error; });

async function files(root, directory = '') {
 const result = [];
 for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
  const path = directory ? `${directory}/${entry.name}` : entry.name;
  if (entry.isDirectory()) result.push(...await files(root, path)); else if (entry.isFile()) result.push(path);
 }
 return result.sort();
}
const moduleTypes = { '.js':'ESModule', '.mjs':'ESModule', '.cjs':'CommonJS', '.wasm':'CompiledWasm', '.bin':'Data', '.txt':'Text', '.html':'Text', '.sql':'Text' };

// The seed's own wrangler carries the Miniflare its preview already runs.
async function miniflareFor(root) {
 const wrangler = createRequire(join(root, 'package.json')).resolve('wrangler/package.json');
 return import(pathToFileURL(createRequire(wrangler).resolve('miniflare')));
}

// Deploy binds its declared secrets. A secret item's verifyStandIn is the
// hosted-valid value this check uses (MAIL_PROVIDER: "resend" where the setup
// default "development" is refused once deployed); then the secret's declared
// default; otherwise stand-ins follow the setup manifest's kind or default.
const standIn = (item, field) => typeof item.verifyStandIn === 'string' && item.verifyStandIn ? item.verifyStandIn : typeof item.default === 'string' && item.default ? item.default : field?.kind === 'email' ? 'owner@example.com' : typeof field?.default === 'string' && field.default ? field.default : randomBytes(24).toString('hex');
const links = html => [...html.matchAll(/(?:src|href)=["'](\/[^"'#?\s]+)/g)].map(match => match[1].slice(1)).filter(path => !path.startsWith('/') && /\.[A-Za-z0-9]+$/.test(path));

// Verification-only runtime bindings. Never write defaults back to the source
// declaration or build: deploy and packaging must still require real inputs.
async function hostedPublicVariables(root, config, declaration, manifest) {
 const present = value => typeof value === 'string' ? Boolean(value.trim()) : value !== undefined && value !== null;
 const vars = { ...declaration.vars }, names = new Set([...Object.keys(config.vars ?? {}), ...Object.keys(vars)]);
 const defaults = source => { for (const [name, value] of Object.entries(source ?? {})) if (!present(vars[name])) vars[name] = value; };
 defaults(config.vars);
 for (const [candidate, select] of deliveryDeclarationSources) {
  const path = await sourcePath(root, candidate, { optional: true });
  if (!path) continue;
  const spec = select(JSON.parse(await readFile(path, 'utf8')));
  if (!spec) continue;
  for (const name of spec.publicVariableNames ?? Object.keys(spec.publicVariables ?? {})) names.add(name);
  defaults(spec.publicVariables);
 }
 const { setupConditionMatches } = await shared('schema/setup-validation.mjs');
 const fields = (manifest.fields ?? []).filter(field => field.kind !== 'secret' && names.has(field.name));
 // A required field may depend on another public input declared after it.
 let changed = true;
 while (changed) {
  changed = false;
  for (const field of fields) {
   if (present(vars[field.name]) || field.when && !setupConditionMatches(field.when, vars)) continue;
   const presentation = field.presentations?.find(item => setupConditionMatches(item.when, vars));
   if (field.presentations && !presentation || !(presentation?.required ?? field.required)) continue;
   vars[field.name] = field.default?.trim() ? field.default : field.kind === 'url' ? `${HOSTED_ORIGIN}/`
    : field.kind === 'select' ? field.options?.find(option => option.value)?.value || standIn({}, field) : standIn({}, field);
   changed = true;
  }
 }
 return vars;
}

async function hostedMigrationInputs(root) {
 for (const [candidate, select] of deliveryDeclarationSources) {
  const path = await sourcePath(root, candidate, { optional: true });
  if (!path) continue;
  const spec = select(await read(path));
  // Packaging takes precedence over its generated integration projection.
  if (spec) return spec;
 }
 return {};
}

/** The build served as rer deploy hosts it, with declared vars, origin and
 * required public inputs and deploy/Managed mail secret stand-ins. `fetch(path, init)` uses the deployed origin. */
export async function serveHosted(root, { declaration: declarationPath = 'deploy.json', wrangler = 'dist/server/wrangler.json', bindings = {}, outboundService, rpc, network, workerEntrypoints = [], publicHosts, smokeAccount = false, fixturePreparation = false, fixtureDiagnostics = false, meter } = {}) {
 const { loopbackFetch } = await shared('loopback-fetch.mjs');
 const build = dirname(join(root, wrangler));
 let config;
 try { config = await read(join(root, wrangler)); }
 catch { throw new RerError('hosted_output_missing', `No production build at ${wrangler}. Run ${rerInvocation()} build, then ${rerInvocation()} verify.`, 1); }
 // The build's own wrangler file says where its assets are: ../client from dist/server.
 const client = resolve(build, config.assets?.directory ?? '../client');
 let declaration;
 try { declaration = await read(join(root, declarationPath)); }
 catch { throw new RerError('hosted_output_missing', `No readable deploy declaration at ${declarationPath}. A seed whose deploy reads another file names it with the commandAdapter option deployDeclaration.`, 1); }
 if (declaration.send_email !== undefined) declaration = withMailInputs(declaration);
 const origins = hostedOrigins(declaration, publicHosts, HOSTED_ORIGIN);
 const manifest = await optional(join(root, 'rer-setup.json'));
 const databases = config.d1_databases ?? [];
 const { migrationPrefix: prefix = '', extraMigrationDirectories = [] } = await hostedMigrationInputs(root);
 const resources = databases.map(({ binding }) => ({ kind: 'd1', binding }));
 const coreDirectories = databases.map(({ binding, migrations_dir }) => ({
  binding, path: resolve(build, migrations_dir ?? 'migrations'), prefix, optional: migrations_dir === undefined,
 }));
 const migrations = await collectMigrations(root, [...coreDirectories, ...extraMigrationDirectories], resources);
 const { Miniflare, convertV4MiniflareOptions = options => options } = await miniflareFor(root);
 const entry = join(build, config.main);
 const rpcServices = await verificationRpc(root, rpc, config.services, network);
 const nativeWorkers = Object.fromEntries(workerEntrypoints.map((entrypoint, index) => [entrypoint, `RER_NATIVE_${index}`]));
 const nativeBindings = Object.fromEntries(Object.entries(nativeWorkers).map(([entrypoint, binding]) => [binding, { name: 'app', entrypoint }]));
 const modules = [entry, ...(await files(build)).map(path => join(build, path)).filter(path => path !== entry && moduleTypes[extname(path)])].map(path => ({ type: moduleTypes[extname(path)], path }));
 const identity = { sourceSha: createHash('sha1').update(randomBytes(16)).digest('hex'), fingerprint: createHash('sha256').update(randomBytes(16)).digest('hex'), versionId: crypto.randomUUID() };
 // Optional integrations stay unconfigured unless verification opts in. Invented
 // endpoint/certificate values can enable an invalid native auth configuration.
 const secrets = Object.fromEntries((declaration.secrets ?? [])
  .filter(item => item.optional !== true || typeof item.verifyStandIn === 'string' && item.verifyStandIn)
  .map(item => [item.binding, standIn(item, manifest.fields?.find(field => field.name === item.binding))]));
 const publicVariables = await hostedPublicVariables(root, config, declaration, manifest);
 const mailProvider = bindings.MAIL_PROVIDER ?? secrets.MAIL_PROVIDER ?? publicVariables.MAIL_PROVIDER;
 for (const binding of await hostedMailCredentials(root, mailProvider)) {
  if (declaration.send_email && ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_API_KEY'].includes(binding)) continue;
  if (!Object.hasOwn(secrets, binding)) secrets[binding] = standIn({}, manifest.fields?.find(field => field.name === binding));
 }
 const options = { host: '127.0.0.1', port: 0, cf: false, workers: [{ name: 'ingress', modules: true, script: ingress, serviceBindings: { APP: 'app', ...nativeBindings } }, ...rpcServices.workers, {
  name: 'app', ...(outboundService ? { outboundService } : {}), modules, modulesRoot: build, compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
  bindings: { ...publicVariables, ...secrets, ...(declaration.originVar ? { [declaration.originVar]: HOSTED_ORIGIN } : {}),
   RER_DEPLOY_SOURCE: identity.sourceSha, RER_DEPLOY_FINGERPRINT: identity.fingerprint, RER_VERSION: { id: identity.versionId, tag: '', timestamp: new Date().toISOString() }, ...bindings },
  ...(declaration.send_email ? { email: { send_email: declaration.send_email } } : {}),
  d1Databases: Object.fromEntries((config.d1_databases ?? []).map(item => [item.binding, item.database_id ?? item.database_name])),
  r2Buckets: Object.fromEntries((config.r2_buckets ?? []).map(item => [item.binding, item.bucket_name])),
  kvNamespaces: Object.fromEntries((config.kv_namespaces ?? []).map(item => [item.binding, item.id ?? item.binding])),
  queueProducers: Object.fromEntries((config.queues?.producers ?? []).map(item => [item.binding, item.queue])),
  queueConsumers: Object.fromEntries((config.queues?.consumers ?? []).map(item => [item.queue, {
   ...(item.max_batch_size !== undefined ? { maxBatchSize: item.max_batch_size } : {}), ...(item.max_batch_timeout !== undefined ? { maxBatchTimeout: item.max_batch_timeout } : {}),
   ...(item.max_retries !== undefined ? { maxRetries: item.max_retries } : {}), ...(item.dead_letter_queue ? { deadLetterQueue: item.dead_letter_queue } : {}), ...(item.retry_delay !== undefined ? { retryDelay: item.retry_delay } : {}),
  }])),
  serviceBindings: rpcServices.serviceBindings,
  durableObjects: Object.fromEntries((config.durable_objects?.bindings ?? []).filter(item => !item.script_name).map(item => [item.name, { className: item.class_name, useSQLite: true }])),
  ...(config.assets ? { assets: { directory: client, binding: config.assets.binding ?? 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: RUN_WORKER_FIRST } } } : {}),
 }] };
 let preparation, producers, held = false, closing = false;
 const waiting = new Set();
 const release = () => { held = false; for (const resume of waiting) resume(); waiting.clear(); };
 // Install the gate before owner hooks retain any D1 handles; replacing
 // Miniflare options later would disconnect those existing handles.
 if (fixturePreparation) {
  const app = options.workers.find(worker => worker.name === 'app');
  const wrapper = join(build, '__rer_preparation.mjs');
  const native = './' + config.main;
  app.modules = [{ type: 'ESModule', path: wrapper, contents:
   `import app from ${JSON.stringify(native)};export * from ${JSON.stringify(native)};export default {...app,async queue(batch,env,ctx){const gate=await env.RER_PREPARATION_QUEUE_GATE.fetch('https://queue.invalid');if(!gate.ok)throw new Error('Preparation host closed');return app.queue(batch,env,ctx)}}` }, ...modules];
  app.serviceBindings = { ...app.serviceBindings, RER_PREPARATION_QUEUE_GATE: async () => {
   if (held) await new Promise(resume => waiting.add(resume));
   return new Response(null, { status: closing ? 410 : 204 });
  } };
  producers = preparationProducers(options, config);
 }
 // `rer size` only: the rows-read meter wraps the app's D1 bindings, composed over the preparation wrapper when
 // there is one. Every other caller leaves `meter` unset and serves the unwrapped build.
 if (meter) {
  const app = options.workers.find(worker => worker.name === 'app');
  app.modules = [{ type: 'ESModule', path: join(build, '__rer_meter.mjs'), contents: meterModule({
   inner: fixturePreparation ? './__rer_preparation.mjs' : './' + config.main,
   d1: (config.d1_databases ?? []).map(item => item.binding),
   durableObjects: (config.durable_objects?.bindings ?? []).filter(item => !item.script_name).map(item => item.class_name),
  }) }, ...app.modules];
  app.serviceBindings = { ...app.serviceBindings, RER_SIZE_METER: meter.service };
 }
 const mf = new Miniflare(convertV4MiniflareOptions(options));
 let loopback;
 try {
  loopback = await mf.ready;
  const { unstable_splitSqlQuery: split } = createRequire(join(root, 'package.json'))('wrangler');
  const rewrites = databases.length ? await readMigrationRewrites(root) : null;
  for (const item of databases) {
   const plan = migrations.filter(migration => migration.binding === item.binding)
    .map(({ binding, ...migration }) => ({ ...migration, statements: split(migration.sql) }));
   await migrate(await mf.getD1Database(item.binding, 'app'), withRewrites(plan, rewrites, { partial: true }));
  }
 } catch (error) { await mf.dispose(); throw error; }
 const preparedDatabase = async binding => {
  if (!(config.d1_databases ?? []).some(item => item.binding === binding)) throw new RerError('hosted_database_invalid', new FixtureDatabaseError().message, 1);
  return preparationDatabase(await mf.getD1Database(binding, 'app'), { diagnose: fixtureDiagnostics });
 };
 const hosted = { client, identity, origin: HOSTED_ORIGIN, origins, databases: (config.d1_databases ?? []).map(item => item.binding),
  worker: async entrypoint => {
   if (!Object.hasOwn(nativeWorkers, entrypoint)) throw new RerError('agent_invoke_invalid', 'Verification can invoke only its declared native Worker entrypoint.', 1);
   return (await mf.getBindings('ingress'))[nativeWorkers[entrypoint]];
  },
  // Only the conformance call sites request these powers. Ordinary hosted
  // checks and owner initialization keep their SELECT-only reader below.
  preparation: async () => preparation ??= (async () => {
   if (!fixturePreparation) throw new RerError('hosted_database_invalid', 'Native preparation requires a disposable conformance host.', 1);
   return Object.freeze({
    database: async binding => (await preparedDatabase(binding)).database,
    scheduled: async ({ scheduledTime = Date.now(), cron } = {}) => {
     if (!Number.isFinite(scheduledTime)) throw new Error('Native scheduled preparation requires a finite Unix millisecond time.');
     if (cron !== undefined && (typeof cron !== 'string' || !cron.trim())) throw new Error('Native scheduled preparation takes a cron expression as text.');
     try {
      const result = await (await mf.getWorker('app')).scheduled({ scheduledTime, ...(cron === undefined ? {} : { cron }) });
      if (result.outcome !== 'ok') throw new Error(result.outcome);
     }
     catch (error) { throw new Error(`Native scheduled preparation failed${fixtureDiagnostics && error.message ? ` (${error.message})` : ''}; fixture values are not logged.`); }
    },
    queues: Object.freeze({ hold: () => { held = true; }, release, ...producers(mf) }),
   });
  })(),
  database: async binding => {
   if (!(config.d1_databases ?? []).some(item => item.binding === binding)) throw new RerError('hosted_database_invalid', 'Verification can read only a declared disposable database binding.', 1);
   const db = await mf.getD1Database(binding, 'app');
   return { prepare(sql) {
    if (typeof sql !== 'string' || !/^\s*SELECT\b/i.test(sql) || sql.includes(';')) throw new RerError('hosted_database_invalid', 'Verification state access is read-only SELECT.', 1);
    return db.prepare(sql);
   } };
  },
  // The same installation again without the named bindings: its Worker restarts, its storage and other bindings stay.
  // Handles taken before it (preparation, history) end; take any later ones from the hosted object again.
  rebind: async names => {
   const app = options.workers.find(worker => worker.name === 'app');
   const removed = Object.fromEntries(names.filter(name => Object.hasOwn(app.bindings, name)).map(name => [name, app.bindings[name]]));
   for (const name of names) delete app.bindings[name];
   await mf.setOptions(convertV4MiniflareOptions(options));
   loopback = await mf.ready;
   // A disposable conformance host can re-pair after proving unpaired behavior.
   return async () => {
    Object.assign(app.bindings, removed);
    await mf.setOptions(convertV4MiniflareOptions(options));
    loopback = await mf.ready;
   };
  },
  // A WebSocket upgrade through the ingress, which the loopback fetch cannot carry: the response holds `webSocket`.
  upgrade: (path, { headers, origin = HOSTED_ORIGIN } = {}) => {
   if (!origins.includes(origin)) throw new RerError('agent_door_origin', 'Agent conformance request must use a declared hosted installation origin.', 1);
   return mf.dispatchFetch(`http://127.0.0.1/${path}`, { headers: { ...headers, upgrade: 'websocket', 'x-rer-original-url': `${origin}/${path}` } });
  },
  // A form a browser posts by navigating. Node's fetch writes its own Sec-Fetch-Mode over the one a browser sends.
  navigate: (path, { headers, body = '' } = {}) => new Promise((resolve, reject) => {
   const sent = httpRequest(loopback, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers, 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document',
    'Content-Length': Buffer.byteLength(body), Connection: 'close', 'x-rer-original-url': `${HOSTED_ORIGIN}/${path}` } }, async answer => {
    try {
     const chunks = [];
     for await (const chunk of answer) chunks.push(chunk);
     const received = new Headers();
     for (let i = 0; i < answer.rawHeaders.length; i += 2) received.append(answer.rawHeaders[i], answer.rawHeaders[i + 1]);
     resolve(new Response([204, 304].includes(answer.statusCode) ? null : Buffer.concat(chunks), { status: answer.statusCode, headers: received }));
    } catch (error) { reject(error); }
   });
   sent.once('error', reject);
   sent.end(body);
  }),
  close: () => { closing = true; release(); return mf.dispose(); },
  fetch: (path, { headers, origin = HOSTED_ORIGIN, ...init } = {}) => {
   if (!origins.includes(origin)) throw new RerError('agent_door_origin', 'Agent conformance request must use a declared hosted installation origin.', 1);
   return loopbackFetch(loopback, { ...init, redirect: 'manual', headers: { ...headers, 'x-rer-original-url': `${origin}/${path}` } });
  } };
 // Only the smoke controller opens and retires its admin in this disposable D1.
 if (smokeAccount) {
  const db = await mf.getD1Database('DB', 'app');
  hosted.smokeRows = async sql => (await db.prepare(sql).all()).results;
 }
 if (fixturePreparation) registerHistoryInstallation(hosted, preparedDatabase);
 return hosted;
}

export async function checkHostedOutput(root, options) {
 const hosted = await serveHosted(root, options), { client, identity } = hosted, failures = [];
 try {
  const request = async path => { const response = await hosted.fetch(path); return { status: response.status, type: response.headers.get('content-type') ?? '', etag: response.headers.get('etag'), body: await response.text() }; };
  const built = await files(client).catch(() => []);
  const documents = await Promise.all(built.filter(path => extname(path) === '.html').map(path => readFile(join(client, path), 'utf8')));
  const home = await request('');
  if (home.status === 200 && home.type.includes('text/html')) documents.push(home.body);
  // Every built file answers 200 by its own path, built `.html` documents included.
  const html = built.filter(path => extname(path) === '.html' && !path.split('/').some(part => part.startsWith('.')));
  const paths = [...new Set([...[...publicAssetPaths(built), ...html].map(path => path.split('/').map(encodeURIComponent).join('/')), ...documents.flatMap(links)])];
  for (let i = 0; i < paths.length; i += 8) await Promise.all(paths.slice(i, i + 8).map(async path => {
   const answer = await request(path);
   if (answer.status !== 200) failures.push(`${answer.status} /${path}`);
   // A browser revisits a built .html with If-None-Match: it must answer 304, not the app's 404.
   else if (answer.etag && path.endsWith('.html')) {
    const again = await hosted.fetch(path, { headers: { 'if-none-match': answer.etag } }); await again.body?.cancel();
    if (again.status !== 304) failures.push(`${again.status} /${path} (If-None-Match)`);
   }
  }));
  failures.sort();
  const health = await request('health');
  let body; try { body = JSON.parse(health.body); } catch {}
  const deployment = body?.deployment ?? {};
  const wrong = health.status !== 200 ? [`HTTP ${health.status}`] : [...(body?.ok === true ? [] : ['ok']), ...['sourceSha', 'fingerprint', 'versionId'].filter(key => deployment[key] !== identity[key]).map(key => `deployment.${key}`)];
  if (wrong.length) failures.push(`/health lacks the deploy identity (${wrong.join(', ')}); it must answer {ok:true, deployment:{sourceSha, fingerprint, versionId}} from RER_DEPLOY_SOURCE, RER_DEPLOY_FINGERPRINT and RER_VERSION.id`);
  if (failures.length) throw new RerError('hosted_output_failed', `The production build would break when hosted: ${rerInvocation()} deploy runs the Worker before static assets (run_worker_first), and served this way:\n  ${failures.join('\n  ')}\nServe built files with staticAssetResponse and answer /health with deploymentHealth (SEED-COMMAND-CONTRACT.md, Hosted assets and deploy identity).`, 1, { failures });
  return { assets: paths.length, health: 'identity' };
 } finally { await hosted.close(); }
}

if (process.argv[1] && await realpath(new URL(import.meta.url)) === await realpath(process.argv[1])) {
 try { console.log(JSON.stringify(await checkHostedOutput(resolve(process.argv[2] ?? '.'), { declaration: process.argv[3] }))); }
 catch (error) { console.error(error.message); process.exitCode = 1; }
}
