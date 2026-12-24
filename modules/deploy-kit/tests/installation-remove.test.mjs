import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloudflare } from '../provider.mjs';
import { ownerTarget, ownerPlan, ownerDeploy } from '../index.mjs';
import { nativeUpload } from '../native-upload.mjs';
import { main as ownerCli } from '../owner-cli.mjs';
import { hash } from '../validation.mjs';
import { ownerProvider } from './owner-provider.mjs';

const code = 'export default {fetch(){return new Response("ok")}}';
const artifact = { version:1, source:{sha:hash(code).slice(0,40),tree:'6'.repeat(40)},run:{id:'0',attempt:'1'},main:'index.js',
  modules:[{path:'index.js',base64:Buffer.from(code).toString('base64'),sha256:hash(code)}],assets:[],migrations:[] };
const declaration = {version:1,project:'just-every/lamp',compatibilityDate:'2026-09-08'};
const app = {...declaration,r2:[{binding:'FILES'}],queues:[{binding:'JOBS'}]};
const refusal = (status,code) => Response.json({success:false,errors:[{code,message:'refused'}]},{status});

test('rer deploy --remove lists what it would delete with --dry-run, takes a page Worker kept in its own record, then the queue and bucket it binds, and finishes on a re-run after a refusal or a lost read-back', async t => {
  const provider = ownerProvider({creationDates:true}); t.after(() => provider.close());
  const {state} = provider;
  const root = await realpath(await mkdtemp(join(tmpdir(),'installation-remove-'))); t.after(() => rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'.rer','deploy'),{recursive:true});
  await writeFile(join(root,'deploy.json'),JSON.stringify(app));
  // The account as a managed hosting grant shows it, with Cloudflare's rule that a bound queue stays.
  let pageRefused = true;
  // Then Cloudflare's rate limit stops the read-back of two runs, after their deletes. It outlasts the three reads each run makes.
  const throttled = ['/r2/buckets','/workers/durable_objects/namespaces'].flatMap(path => [path,path,path]);
  const page = 'lamp-page-production';
  const fetch = async (input, init = {}) => {
    const {pathname} = new URL(input), method = init.method ?? 'GET';
    if (pathname.endsWith('/jobs')) return refusal(403,10000);
    if (method === 'GET' && state.buckets.length === 0 && !state.queues.length && throttled.length && pathname.endsWith(throttled[0])) { throttled.shift(); return refusal(429,971); }
    if (method === 'DELETE' && pathname.endsWith(`/workers/scripts/${page}`) && pageRefused) return refusal(403,10000);
    if (method === 'DELETE' && /\/queues\/[0-9a-f]{32}$/.test(pathname) && state.scripts.get(page).settings) return refusal(400,11005);
    return provider.fetch(input,init);
  };
  // One object's DELETE leaves Node's HTTP client, not fetch: it goes to the run's API base.
  const proxy = http.createServer(async (request,response) => {
    const answer = await fetch(`https://api.cloudflare.com${request.url}`,{method:request.method,headers:{Authorization:request.headers.authorization}});
    response.writeHead(answer.status,{'content-type':'application/json'}).end(await answer.text());
  });
  await new Promise(resolve => proxy.listen(0,'127.0.0.1',resolve));
  const base = process.env.CLOUDFLARE_API_BASE_URL;
  process.env.CLOUDFLARE_API_BASE_URL = `http://127.0.0.1:${proxy.address().port}/client/v4`;
  t.after(() => { proxy.close(); if (base === undefined) delete process.env.CLOUDFLARE_API_BASE_URL; else process.env.CLOUDFLARE_API_BASE_URL = base; });

  const api = cloudflare({...provider});
  const target = await ownerTarget(api,{project:declaration.project,environment:'production'});
  const record = name => join(root,'.rer','deploy',name);
  await ownerDeploy({api,target,artifact,plan:ownerPlan(target,app,artifact),statePath:record('production.json'),fetch:provider.fetch});
  // The page Worker goes up and is recorded as Lamp's own deploy hook does it.
  state.addScript(page);
  const fingerprint = hash('page'), upload = new FormData();
  upload.set('metadata',new Blob([JSON.stringify({main_module:'index.js',compatibility_date:declaration.compatibilityDate,
    bindings:[{type:'plain_text',name:'RER_DEPLOY_FINGERPRINT',text:fingerprint}],annotations:{'workers/message':`rer-deploy:${fingerprint}`}})]));
  upload.set('index.js',new Blob([code],{type:'application/javascript+module'}),'index.js');
  await nativeUpload({api,target:{...target,worker:page},statePath:record('production.page.json'),fingerprint,
    sleep:async () => {}, async upload() {
      const response = await api.request(`/workers/scripts/${page}?bindings_inherit=strict`,{method:'PUT',body:upload});
      provider.fail('GET',new RegExp(`/workers/scripts/${page}/versions/${response.deployment_id}$`),{status:404,errors:[{code:10007,message:'This Worker does not exist'}]});
      return response;
    }});
  state.objects.set('lamp-production-files',new Map([['status/page.html','x'],['status/feed.xml','x']]));

  const credentials = {CLOUDFLARE_ACCOUNT_ID:provider.accountId,CLOUDFLARE_API_TOKEN:provider.token};
  const remove = (env = credentials, ...flags) => ownerCli(['remove','--declaration','deploy.json','--environment','production',...flags],env,{cwd:root,fetch});
  // The plan reads and changes nothing; without credentials it is the records' own list.
  const records = () => Promise.all(['production.json','production.page.json'].map(name => readFile(record(name),'utf8')));
  const recorded = await records(), writes = state.writes.length, calls = state.calls.length;
  const names = {workers:[{name:page},{name:'lamp-production'}],d1:[],kv:[],queues:[{name:'lamp-production-jobs'}]};
  assert.deepEqual((await remove({},'--dry-run')).plan, {environment:'production',worker:'lamp-production',providerChecked:false,origin:target.origin,...names,r2:[{name:'lamp-production-files'}]});
  assert.equal(state.calls.length,calls);
  assert.deepEqual((await remove(credentials,'--dry-run')).plan, {environment:'production',worker:'lamp-production',providerChecked:true,origin:target.origin,...names,r2:[{name:'lamp-production-files',files:2}]});
  assert.deepEqual([await records(),state.writes.length],[recorded,writes]);
  await assert.rejects(remove(), error => error.remaining.includes(`worker:${page}`) && error.remaining.includes('queues:lamp-production-jobs'));
  assert.ok(state.settings, 'a page Worker that stays keeps the app and its data');
  assert.equal(state.queues.length,1);

  pageRefused = false;
  await assert.rejects(remove());
  await assert.rejects(remove());
  assert.deepEqual(throttled,[]);
  assert.deepEqual((await remove()).remaining,[]);
  assert.deepEqual([state.scripts.get(page).settings,state.settings,state.queues,state.buckets,state.databases],[null,null,[],[],[]]);
  assert.deepEqual(await readdir(join(root,'.rer','deploy')),[]);
});
