import test from 'node:test';
import assert from 'node:assert/strict';
import { access, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ownerProvider } from '../modules/deploy-kit/tests/owner-provider.mjs';
import { hash } from '../modules/deploy-kit/validation.mjs';
import { isolatedOwnerDeploy } from './isolated-deploy-controller.mjs';
import { parse } from './parse.mjs';

const base = resolve(import.meta.dirname, '..');
const file = (path, text) => { const bytes = Buffer.from(text); return {path, sha256:hash(bytes), base64:bytes.toString('base64')}; };

// A two-host product (an operator app and its public page) deploys isolated: one build, the app Worker and its
// companion public Worker, against the fake Cloudflare edge. The page's Worker Durable Objects are the app's.
test('isolated deploy uploads a declared public Worker beside the app, and a public origin refuses only when it has a value', async t => {
 const parent = await realpath(await mkdtemp(join(tmpdir(), 'rer-public-worker-')));
 const checkout = join(parent, 'checkout'), control = join(parent, 'control'), settings = join(parent, 'settings.env');
 const provider = ownerProvider();
 const saved = {...process.env};
 t.after(async () => { provider.close(); for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); await rm(parent, {recursive:true, force:true}); });
 Object.assign(process.env, {CLOUDFLARE_ACCOUNT_ID:provider.accountId, CLOUDFLARE_API_TOKEN:provider.token});
 delete process.env.RER_DEPLOY_TRUST;
 await mkdir(checkout); await mkdir(control, {mode:0o700});
 // The reference declaration as Base makes it (PUBLIC_ORIGIN declared), with a Durable Object and the page Worker.
 const declaration = JSON.parse(await readFile(join(base, 'default-seed/deploy.json'), 'utf8'));
 declaration.durableObjects = [{binding:'PAGES', className:'PageCache', storage:'sqlite'}];
 // Outbound mail off (MAIL_PROVIDER=none): the owner signs in with rer signin, so no provider key is needed.
 declaration.secrets.find(item => item.binding === 'MAIL_API_KEY').optional = true;
 declaration.publicWorker = {suffix:'page', hostSetting:'PAGE_HOST', appHostSetting:'APP_HOST', serviceBinding:'PUBLIC_PAGE_WORKER'};
 await writeFile(join(control, 'deploy.json'), JSON.stringify(declaration), {mode:0o600});
 await cp(join(base, 'default-seed/rer-setup.json'), join(control, 'rer-setup.json'));
 const app = 'default-seed-reference-production', page = 'default-seed-reference-page-production';
 const target = {project:declaration.project, environment:'production', worker:app, ownerPath:'/auth/bootstrap', returnTo:'/', mailOffSignIn:'rer signin'};
 const approve = async more => writeFile(join(control, 'target.json'), JSON.stringify({...target, ...more}), {mode:0o600});
 provider.state.addScript(page);

 // The app's routes the deploy reaches after its upload: the owner claim, its sign-out and the setup and entry reads.
 const uploads = [], claims = [];
 t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
  const url = new URL(input), method = init.method ?? 'GET';
  if (url.hostname === `${app}.fixture-account.workers.dev` && url.pathname !== '/health') {
   if (url.pathname === '/auth/bootstrap') { claims.push(method); return new Response(null, {status:303, headers:{location:'/', 'set-cookie':'session=fixture; Path=/'}}); }
   if (url.pathname === '/auth/signout') return new Response(null, {status:204});
   if (url.pathname === '/api/identity/setup-status') return Response.json({setupRequired:false});
   if (method === 'GET' && !url.pathname.startsWith('/index')) return new Response('<!doctype html><title>app</title>', {headers:{'content-type':'text/html'}});
  }
  const script = /\/workers\/scripts\/([^/?]+)$/.exec(url.pathname)?.[1];
  if (method === 'PUT' && script && url.searchParams.get('bindings_inherit') === 'strict') uploads.push({script, ...JSON.parse(await init.body.get('metadata').text())});
  if (method === 'DELETE' && script) uploads.push({script, deleted:true});
  return provider.fetch(input, init);
 });

 const source = {sha:'a'.repeat(40), tree:'b'.repeat(40)};
 const artifact = {version:1, source, run:{id:'1', attempt:'1'}, main:'index.js', modules:[file('index.js', 'export default {fetch(){}}')], assets:[file('index.html', 'page')], migrations:[]};
 const deploy = (flags = []) => isolatedOwnerDeploy({root:checkout, controlRoot:control, source, out:{progress(){}},
  options:parse(['deploy', '--cwd', checkout, '--env-file', settings, '--non-interactive', '--json', ...flags]),
  prepare:async inputs => ({declaration:{...declaration}, owner:{path:'/auth/bootstrap', returnTo:'/'}, mailProvider:inputs.mailProvider, artifact})});
 const settingsFile = origin => writeFile(settings, `OWNER_EMAIL=owner@example.com\nMAIL_PROVIDER=none\nPUBLIC_ORIGIN=${origin}\n`, {mode:0o600});

 // The operator approves the page Worker by name, as the printed prepare line writes it.
 await approve({});
 await settingsFile('');
 await assert.rejects(deploy(), new RegExp(`set "publicWorker": "${page}" in`));
 await approve({publicWorker:page});
 // A custom public origin with a value serves its own address: isolated owner sign-in refuses it before any request.
 await settingsFile('https://status.example.com');
 await assert.rejects(deploy(), error => error.trustedAlternative && /own workers\.dev origin/.test(error.message));
 assert.equal(provider.state.calls.length, 0);

 // Unset (empty), the origin stays workers.dev and the deploy goes ahead.
 await settingsFile('');
 const result = await deploy();
 assert.equal(result.origin, `https://${app}.fixture-account.workers.dev`);
 assert.deepEqual(result.publicWorker, {worker:page, origin:`https://${page}.fixture-account.workers.dev`});
 assert.deepEqual(claims, ['POST'], 'only the app Worker takes the owner claim');
 // First install: the page's modules alone, the app bound to it, then the page with the app's storage and objects.
 assert.deepEqual(uploads.map(item => item.script), [page, app, page]);
 const [bootstrap, appUpload, pageUpload] = uploads;
 assert.deepEqual(bootstrap.bindings.map(item => item.name), ['RER_DEPLOY_FINGERPRINT']);
 assert.equal(bootstrap.migrations, undefined);
 const binding = (upload, name) => upload.bindings.find(item => item.name === name);
 assert.deepEqual(binding(appUpload, 'PUBLIC_PAGE_WORKER'), {type:'service', name:'PUBLIC_PAGE_WORKER', service:page});
 assert.ok(appUpload.migrations?.new_sqlite_classes.includes('PageCache'));
 for (const upload of [appUpload, pageUpload]) {
  assert.equal(binding(upload, 'PAGE_HOST').text, `${page}.fixture-account.workers.dev`);
  assert.equal(binding(upload, 'APP_HOST').text, `${app}.fixture-account.workers.dev`);
  assert.equal(binding(upload, 'AUTH_ORIGIN').text, `https://${app}.fixture-account.workers.dev`);
 }
 assert.deepEqual(binding(pageUpload, 'PAGES'), {type:'durable_object_namespace', name:'PAGES', class_name:'PageCache', script_name:app});
 assert.equal(pageUpload.migrations, undefined);
 assert.equal(binding(pageUpload, 'PUBLIC_PAGE_WORKER'), undefined);
 assert.equal(binding(pageUpload, 'SETUP_TOKEN'), undefined, 'the page Worker never holds the setup token');
 assert.equal(binding(pageUpload, 'SESSION_SECRET').type, 'secret_text');
 assert.equal(binding(pageUpload, 'RER_DEPLOY_FINGERPRINT').text, binding(appUpload, 'RER_DEPLOY_FINGERPRINT').text);
 assert.equal(provider.state.scripts.get(page).subdomain, true);
 const record = JSON.parse(await readFile(join(control, '.rer/deploy/production.json'), 'utf8'));
 assert.equal(record.owned.publicWorker.status, 'created');
 assert.equal(record.receipt.publicWorker.worker, page);
 assert.ok(!record.receipt.secrets.includes('SETUP_TOKEN') || record.retiredSecrets?.includes('SETUP_TOKEN'), 'the claim retired the setup token');

 // A repeat of the same build uploads nothing to either Worker.
 uploads.length = 0;
 await deploy();
 assert.deepEqual(uploads, []);

 // Removal deletes the page Worker first, then the app and its data.
 await deploy(['--remove', '--yes']);
 assert.deepEqual(uploads.map(item => item.script), [page, app]);
 assert.equal(provider.state.scripts.get(page).settings, null);
 await assert.rejects(access(join(control, '.rer/deploy/production.json')), {code:'ENOENT'});
});
