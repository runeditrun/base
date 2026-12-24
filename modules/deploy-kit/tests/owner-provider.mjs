import { randomUUID } from 'node:crypto';
import { DatabaseSync } from '../../container/adapters/d1-sqlite.mjs';
import { providerFixture } from './provider-fixture.mjs';

/** Fake Cloudflare account for owner-account mode tests. It reuses the existing
 * SQLite-backed fixture unchanged and adds Workers KV namespaces, resources that
 * someone else created, and injected failures (an HTTP status or a lost response). */
export function ownerProvider({creationDates = true, workersSettings} = {}) {
  const fixture = providerFixture({workersSettings});
  let created = 0;
  const stamp = () => new Date(Date.UTC(2026,9,8,0,0,created++)).toISOString();
  const {state} = fixture;
  state.kv = [];
  state.r2Jobs = new Map();
  const failures = [];
  let settingsBarrier, uploaded = false;
  let lag = null;
  const prefix = `/client/v4/accounts/${fixture.accountId}`;
  const ok = (result, result_info) => Response.json({success:true,errors:[],result,...(result_info ? {result_info} : {})});
  const fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const rawPath = String(input).slice(url.origin.length).split('?')[0];
    const path = rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) : null;
    if (uploaded && method === 'GET' && path?.endsWith('/settings') && settingsBarrier) {
      return settingsBarrier.wait(init.signal);
    }
    const index = failures.findIndex(x => x.method === method && path !== null && x.path.test(path)
      && (!x.sql || typeof init.body === 'string' && x.sql.test(JSON.parse(init.body).sql)));
    if (index < 0) {
      const response = await handle(input, init);
      if (method === 'PUT' && url.searchParams.get('bindings_inherit') === 'strict') uploaded = true;
      return response;
    }
    const [failure] = failures.splice(index,1);
    state.calls.push({method,path,search:url.search,failed:true});
    // A lost response or gateway error after the provider already applied the request.
    if (failure.afterApply) await handle(input,init);
    // The next read of the live Worker is refused, so this run cannot confirm the upload.
    if (failure.unreadable) failures.push({method:'GET',path:/\/deployments$/,status:403});
    if (failure.afterApply && failure.status === undefined) throw new TypeError('test-only lost response');
    if (failure.transport) throw new TypeError('test-only connection reset');
    return Response.json({success:false,errors:failure.errors ?? [{code:10000,message:'injected failure'}]},{status:failure.status});
  };
  const handle = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const rawPath = String(input).slice(url.origin.length).split('?')[0];
    const path = rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) : null;
    if (url.origin === 'https://api.cloudflare.com' && path === '/storage/kv/namespaces') {
      if (init.headers?.Authorization !== `Bearer ${fixture.token}`) throw new Error('wrong test credential');
      state.calls.push({method,path,search:url.search});
      if (method === 'GET') {
        const page = Number(url.searchParams.get('page') ?? 1);
        return ok(state.kv.slice((page - 1) * 100, page * 100),{page,per_page:100,count:Math.min(100,Math.max(0,state.kv.length - (page - 1) * 100)),total_count:state.kv.length});
      }
      const body = JSON.parse(init.body);
      if (state.kv.some(x => x.title === body.title)) return Response.json({success:false,errors:[{code:10014,message:'exists'}]},{status:400});
      const row = {id:randomUUID().replaceAll('-',''),title:body.title,supports_url_encoding:true};
      state.kv.push(row); state.writes.push({method,path,body}); return ok(row);
    }
    const namespace = path && /^\/storage\/kv\/namespaces\/([^/]+)(\/keys)?$/.exec(path);
    if (url.origin === 'https://api.cloudflare.com' && namespace) {
      state.calls.push({method,path,search:url.search});
      const row = state.kv.find(x => x.id === namespace[1]);
      if (row && namespace[2]) return ok((row.keys ?? []).slice(0,Number(url.searchParams.get('limit') ?? 1000)));
      if (row && method === 'DELETE') { state.kv.splice(state.kv.indexOf(row),1); state.writes.push({method,path}); return ok(null); }
      return row ? ok(row) : Response.json({success:false,errors:[{code:10013,message:'missing'}]},{status:404});
    }
    if (lag && lag.reads > 0 && url.origin === 'https://api.cloudflare.com' && path === '/d1/database' && method === 'GET' && state.databases.length > lag.known) {
      // The account listing runs behind a create: the new database is counted by its rows
      // only ('count', as measured on 13 October 2026) or missing altogether ('omit').
      lag.reads--; state.calls.push({method,path,search:url.search,lagged:true});
      const rows = state.databases.map(({db,...x}) => x), shown = lag.shape === 'omit' ? rows.slice(0,lag.known) : rows;
      return ok(shown,{page:1,total_count:lag.shape === 'omit' ? shown.length : rows.length - 1,total_pages:1});
    }
    const jobs = path && /^\/r2\/buckets\/([^/]+)\/jobs(?:\/([^/]+))?$/.exec(path);
    if (url.origin === 'https://api.cloudflare.com' && jobs) {
      if (init.headers?.Authorization !== `Bearer ${fixture.token}`) throw new Error('wrong test credential');
      state.calls.push({method,path,search:url.search});
      const [,bucket,id] = jobs;
      if (!state.buckets.some(row => row.name === bucket)) return Response.json({success:false,errors:[]},{status:404});
      const jobsForBucket = state.r2Jobs.get(bucket) ?? new Map();
      if (method === 'POST' && !id) {
        const body = JSON.parse(init.body);
        if (body.jobType !== 'prefixDelete' || body.prefix !== '') throw new Error('unexpected R2 purge request');
        const job = {id:randomUUID(),jobType:body.jobType,prefixDelete:{prefix:body.prefix,deletedObjects:0,isBucketClear:true},status:'ENQUEUED'};
        jobsForBucket.set(job.id,job);
        state.r2Jobs.set(bucket,jobsForBucket);
        state.writes.push({method,path,body});
        return ok(job);
      }
      if (method === 'GET' && !id) {
        const status = url.searchParams.get('status');
        return ok({jobs:[...jobsForBucket.values()].filter(job => !status || job.status === status)});
      }
      const job = jobsForBucket.get(id);
      if (method !== 'GET' || !job) throw new Error('unexpected R2 job operation');
      if (job.status === 'ENQUEUED' || job.status === 'RUNNING') {
        job.status = 'COMPLETED';
        job.prefixDelete.deletedObjects = state.objects.get(bucket)?.size ?? 0;
        state.objects.get(bucket)?.clear();
      }
      return ok(job);
    }
    const objects = path && /^\/r2\/buckets\/([^/]+)\/objects(?:\/(.+))?$/.exec(path);
    if (url.origin === 'https://api.cloudflare.com' && objects) {
      if (init.headers?.Authorization !== `Bearer ${fixture.token}`) throw new Error('wrong test credential');
      state.calls.push({method,path,search:url.search});
      if (!state.buckets.some(row => row.name === objects[1])) return Response.json({success:false,errors:[]},{status:404});
      const values = state.objects.get(objects[1]) ?? new Map();
      if (method === 'GET' && !objects[2]) {
        const cursor = url.searchParams.get('cursor');
        const after = cursor ? Buffer.from(cursor,'base64url').toString() : undefined;
        const keys = [...values.keys()].sort().filter(key => after === undefined || key > after);
        const limit = Number(url.searchParams.get('per_page') ?? 1000);
        const page = keys.slice(0,limit), truncated = keys.length > page.length;
        return ok(page.map(key => ({key})), {per_page:limit,is_truncated:truncated,...(truncated ? {cursor:Buffer.from(page.at(-1)).toString('base64url')} : {})});
      }
      if (method === 'DELETE' && objects[2]) {
        const key = decodeURIComponent(objects[2]);
        values.delete(key); state.writes.push({method,path}); return ok({key});
      }
      throw new Error('unexpected object operation');
    }
    if (creationDates && url.origin === 'https://api.cloudflare.com' && path === '/r2/buckets' && method === 'POST') {
      // Real R2 bucket rows carry a creation_date; the shared fixture's rows do not.
      await (await fixture.fetch(input,init)).arrayBuffer();
      const row = state.buckets.find(x => x.name === JSON.parse(init.body).name); row.creation_date = stamp();
      return ok(row);
    }
    return fixture.fetch(input,init);
  };
  return {...fixture, fetch, objectDelete:(path, options) => fetch(`https://api.cloudflare.com${path}`, {...options,method:'DELETE'}),
    /** Hold the post-upload settings read until its caller aborts it. */
    holdSettingsAfterUpload() {
      const entered = Promise.withResolvers(), aborted = Promise.withResolvers();
      let reads = 0, pending = 0;
      settingsBarrier = {async wait(signal) {
        reads++; pending++;
        const stopped = Promise.withResolvers();
        const abort = () => { aborted.resolve(); stopped.reject(signal.reason); };
        try {
          if (signal.aborted) abort(); else signal.addEventListener('abort',abort,{once:true});
          entered.resolve();
          return await stopped.promise;
        } finally { signal.removeEventListener('abort',abort); pending--; }
      }};
      return {entered:entered.promise,aborted:aborted.promise,get reads() { return reads; },get pending() { return pending; }};
    },
    fail(method, path, options = {status:500}) { failures.push({method,path,...options}); },
    /** Someone saves the Worker's variables in Cloudflare's dashboard without `names`: one new version of the same script. */
    async deleteVariables(...names) {
      const response = await fixture.fetch(`https://api.cloudflare.com${prefix}/workers/scripts/any/settings`, {method:'PATCH',headers:{Authorization:`Bearer ${fixture.token}`},
        body:JSON.stringify({bindings:state.settings.bindings.filter(row => !names.includes(row.name))})});
      if (!response.ok) throw new Error(`fixture settings answered ${response.status}`);
    },
    /** For its next `reads` listings, the D1 list does not yet show a database created after this call. */
    lagD1(reads, shape = 'count') { lag = {reads,shape,known:state.databases.length}; },
    /** Resources that exist in the account but were not created by the kit. */
    foreign: {
      d1(name) { state.databases.push({uuid:randomUUID(),name,db:new DatabaseSync(':memory:')}); },
      r2(name) { state.buckets.push({name,jurisdiction:'default',storage_class:'Standard',...(creationDates ? {creation_date:stamp()} : {})}); },
      kv(title) { state.kv.push({id:randomUUID().replaceAll('-',''),title,supports_url_encoding:true}); },
      queues(name) { state.queues.push({queue_id:randomUUID().replaceAll('-',''),queue_name:name,consumers:[]}); },
      worker() { state.settings = {bindings:[]}; },
      /** Someone else uploads to the Worker's name: a new version, deployment and etag. */
      replaceWorker() {
        const id = randomUUID(), bindings = [{name:'FOREIGN',type:'plain_text',text:'not-ours'}];
        state.settings = {bindings}; state.version = {id,resources:{bindings,script:{etag:'foreign-etag'}}};
        state.deployments = [{id:randomUUID(),versions:[{version_id:id,percentage:100}]}];
      },
    }};
}
