import { DatabaseSync } from '../../container/adapters/d1-sqlite.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { hash } from '../validation.mjs';
export function providerFixture({handlers = ['fetch','scheduled'], workersSettings} = {}) {
  const accountId = 'a'.repeat(32); const token = 'test-only-provider-token';
  const state = {calls:[],writes:[],databases:[],buckets:[],queues:[],namespaces:[],settings:null,version:null,deployments:[],secrets:[],content:new Map(),subdomain:false,schedules:[],objects:new Map(),failSql:null,healthOverride:null,accountName:'fixture-account',takenNames:[]};
  // Model the provider's detected-handler response at the network edge. Tests
  // can change this before any upload; Worker modules are inert upload bytes.
  state.uploadHandlers = structuredClone(handlers);
  // A further script a test adds (a companion Worker) answers from its own fields while `state` keeps the first one's.
  // Its requests must not overlap the first script's, which the deploy kit's sequential provider calls never do.
  const scriptFields = ['settings','version','versions','deployments','secrets','schedules','subdomain'];
  state.scripts = new Map();
  state.addScript = name => state.scripts.set(name, {settings:null,version:null,versions:[],deployments:[],secrets:[],schedules:[],subdomain:false});
  const ok = (result, result_info) => Response.json({success:true,errors:[],result,...(result_info ? {result_info}:{})});
  const missing = () => Response.json({success:false,errors:[{code:100,message:'missing'}]},{status:404});
  function write(method,path,body) { state.writes.push({method,path,body}); }
  // A secret change deploys a new version of the same script, as the provider does.
  function secretVersion() {
    if (!state.version) return;
    const id = randomUUID();
    const bindings = [...state.version.resources.bindings.filter(row => row.type !== 'secret_text'), ...state.secrets.map(({name}) => ({name,type:'secret_text'}))];
    state.content.set(id,state.content.get(state.version.id));
    state.version = {...structuredClone(state.version),id};
    state.version.annotations = {'workers/triggered_by':'secret'};
    state.version.resources.bindings = structuredClone(bindings);
    state.settings.bindings = structuredClone(bindings);
    state.versions = [state.version,...(state.versions ?? [])];
    state.deployments = [{id:randomUUID(),versions:[{version_id:id,percentage:100}]},...state.deployments];
  }
  const imports = new Map();
  const fetch = async (input,init={}) => {
    const url = new URL(input); const method = init.method ?? 'GET'; const path = url.pathname.slice(`/client/v4/accounts/${accountId}`.length);
    if (url.hostname === `${accountId}.r2.cloudflarestorage.com`) {
      if (init.headers?.Authorization || init.redirect !== 'error') throw Error('unsafe import upload');
      // fetch derives Content-Length from the Buffer; an explicit one is doubled to "n, n", which undici 7 refuses.
      if (Object.keys(init.headers ?? {}).some(name => /^(content-length|transfer-encoding|host|connection)$/i.test(name))) throw Error('import upload sets a header fetch owns');
      const entry = imports.get(url.pathname.slice(1));
      if (!entry || method !== 'PUT') throw Error('unknown import upload');
      entry.sql = Buffer.from(init.body).toString('utf8');
      const etag = createHash('md5').update(init.body).digest('hex');
      if (etag !== entry.etag) throw Error('import bytes changed');
      return new Response(null, {headers:{etag:`"${etag}"`}});
    }
    if (url.hostname.endsWith('.workers.dev')) {
      if (init.headers?.Authorization) throw Error('health received token');
      if (state.healthOverride) return state.healthOverride();
      const vars = Object.fromEntries(state.settings.bindings.filter(x => x.type === 'plain_text').map(x => [x.name,x.text]));
      return Response.json({ok:true,deployment:{sourceSha:vars.RER_DEPLOY_SOURCE,fingerprint:vars.RER_DEPLOY_FINGERPRINT,versionId:state.version.id}});
    }
    if (url.origin !== 'https://api.cloudflare.com' || !url.pathname.startsWith(`/client/v4/accounts/${accountId}/`)) throw Error('wrong provider destination');
    if (init.headers?.Authorization !== `Bearer ${path === '/workers/assets/upload' ? 'fixture-upload-jwt':token}`) throw Error('wrong token');
    state.calls.push({method,path,search:url.search});
    if (path === '/workers/settings' && method === 'GET') return workersSettings ? ok(workersSettings) : missing();
    // A body-less request (DELETE) can arrive as an empty string through a network edge.
    const body = typeof init.body === 'string' ? (init.body ? JSON.parse(init.body) : undefined) : init.body;
    const list = rows => ok(rows,{page:Number(url.searchParams.get('page') ?? 1),total_count:rows.length,total_pages:1});
    if (path === '/d1/database') {
      if (method === 'GET') return list(state.databases.map(({db,...x}) => x));
      const row = {uuid:randomUUID(),name:body.name,db:new DatabaseSync(':memory:')};row.db.exec('PRAGMA foreign_keys=ON');state.databases.push(row);write(method,path,body);return ok({uuid:row.uuid,name:row.name});
    }
    const d1 = /^\/d1\/database\/([^/]+)(\/query|\/import)?$/.exec(path);
    if (d1) {
      const row = state.databases.find(x => x.uuid === d1[1]); if (!row) return missing();
      if (method === 'DELETE') { row.db.close(); state.databases.splice(state.databases.indexOf(row),1); write(method,path); return ok(null); }
      if (!d1[2]) return ok({uuid:row.uuid,name:row.name});
      if (d1[2] === '/import') {
        if (body.action === 'init') {
          const filename = randomUUID();
          imports.set(filename,{etag:body.etag});
          return ok({filename,upload_url:`https://${accountId}.r2.cloudflarestorage.com/${filename}?signature=fixture-only`});
        }
        if (body.action !== 'ingest') throw Error('unexpected import action');
        const entry = imports.get(body.filename);
        if (!entry?.sql || entry.etag !== body.etag) throw Error('missing import bytes');
        write(method,path,{sql:entry.sql});
        try {
          if (state.failSql && entry.sql.includes(state.failSql)) throw Error('failure');
          row.db.exec('BEGIN'); row.db.exec(entry.sql); row.db.exec('COMMIT');
          return ok({success:true,type:'import',status:'complete',messages:[],result:{num_queries:1,final_bookmark:'fixture-bookmark'}});
        } catch (error) {
          // D1 rolls the whole file back and reports SQLite's reason, as Wrangler reads it.
          if (row.db.isTransaction) row.db.exec('ROLLBACK');
          return ok({success:false,type:'import',status:'error',error:error.message,messages:[]});
        }
      }
      // Bound single queries and batch requests use the real SQLite transaction.
      if (body.batch || body.params) {
        const statements = body.batch ?? [body];
        write(method,path,body);
        try {
          row.db.exec('BEGIN');
          const results = statements.map(({sql,params = []}) => {
            if (state.failSql && sql.includes(state.failSql)) throw Error('failure');
            const before = row.db.prepare('SELECT total_changes() n').get().n;
            const statement = row.db.prepare(sql);
            const results = statement.columns().length ? statement.all(...params) : (statement.run(...params), []);
            return {success:true,results,meta:{changes:row.db.prepare('SELECT total_changes() n').get().n-before}};
          });
          row.db.exec('COMMIT'); return ok(results);
        } catch {
          row.db.exec('ROLLBACK'); return Response.json({success:false,errors:[{code:1,message:'failure'}]});
        }
      }
      const sql = body.sql;
      // D1 refuses a compound SELECT of more than five terms (measured 17 Oct 2026).
      if (/^SELECT /i.test(sql) && (sql.match(/\b(?:UNION|INTERSECT|EXCEPT)\b/gi) ?? []).length > 4) return Response.json({success:false,errors:[{code:7500,message:'too many terms in compound SELECT: SQLITE_ERROR'}]},{status:400});
      if (/^SELECT /i.test(sql)) return ok([{success:true,results:row.db.prepare(sql).all()}]);
      if (/CREATE\s+(?:(?:TEMP|TEMPORARY)\s+)?TRIGGER/i.test(sql)) throw Error('trigger must use file import');
      write(method,path,body);
      if (state.failSql && sql.includes(state.failSql)) return Response.json({success:false,errors:[{code:1,message:'failure'}]});
      try { row.db.exec('BEGIN'); row.db.exec(sql); row.db.exec('COMMIT'); return ok([{success:true,results:[]}]); }
      catch { row.db.exec('ROLLBACK'); return Response.json({success:false,errors:[{code:1,message:'failure'}]}); }
    }
    if (path === '/r2/buckets') {
      if (method === 'GET') return ok({buckets:state.buckets},{per_page:100});
      const row = {name:body.name,jurisdiction:'default',storage_class:'Standard'};state.buckets.push(row);write(method,path,body);return ok(row);
    }
    if (path.startsWith('/r2/buckets/') && method === 'DELETE') {
      const row = state.buckets.find(x => x.name === path.split('/').at(-1)); if (!row) return missing();
      if (state.objects.get(row.name)?.size) return Response.json({success:false,errors:[{code:10008,message:'The bucket you tried to delete is not empty'}]},{status:409});
      state.buckets.splice(state.buckets.indexOf(row),1); write(method,path); return ok({});
    }
    if (path.startsWith('/r2/buckets/')) return state.buckets.find(x => x.name === path.split('/').at(-1)) ? ok(state.buckets.find(x => x.name === path.split('/').at(-1))) : missing();
    if (path === '/queues') {
      if (method === 'GET') return list(state.queues);
      const row = {queue_id:randomUUID().replaceAll('-',''),queue_name:body.queue_name,consumers:[]};state.queues.push(row);write(method,path,body);return ok(row);
    }
    const queue = /^\/queues\/([^/]+)(\/consumers)?(?:\/([^/]+))?$/.exec(path);
    if (queue) {
      const row = state.queues.find(x => x.queue_id === queue[1]); if (!row) return missing();
      if (method === 'DELETE') { write(method,path); if (queue[2]) row.consumers = row.consumers.filter(x => x.consumer_id !== queue[3]); else state.queues.splice(state.queues.indexOf(row),1); return ok(null); }
      if (!queue[2]) return ok(row);
      if (method === 'GET') return ok(row.consumers);
      const consumer = {...body,consumer_id:queue[3] ?? randomUUID().replaceAll('-','')};row.consumers=[consumer];write(method,path,body);return ok(consumer);
    }
    if (path === '/workers/durable_objects/namespaces') return list(state.namespaces);
    const refused = (status,code,message) => Response.json({success:false,errors:[{code,message}]},{status});
    if (path === '/workers/subdomain' && method === 'PUT') {
      if (state.takenNames.includes(body.subdomain)) return refused(409,10031,'Subdomain is not available');
      // Cloudflare does not say that it refuses this for an account that has a name: the fixture replaces it, as the worst case.
      state.accountName = body.subdomain; write(method,path,body); return ok({subdomain:state.accountName});
    }
    if (path === '/workers/subdomain') return state.accountName ? ok({subdomain:state.accountName}) : refused(404,10007,'workers.api.error.subdomain_not_found');
    if (path.startsWith('/workers/subdomains/')) return state.takenNames.includes(path.split('/').at(-1)) ? refused(409,10031,'Subdomain is not available') : refused(404,10032,'Subdomain is available');
    if (path === '/workers/assets/upload') {write(method,path);return ok({jwt:'fixture-complete-jwt'});}
    const versionContent = /^\/workers\/workers\/[^/]+\/versions\/([^/]+)$/.exec(path);
    if (versionContent && method === 'GET' && url.searchParams.get('include') === 'modules') {
      const id = versionContent[1], content = state.content.get(id);
      if (!content) return missing();
      return ok({id,main_module:content.entry,modules:content.files.map(file => ({
        name:file.path,content_type:file.type,content_base64:file.bytes.toString('base64'),
      }))});
    }
    const worker = /^\/workers\/scripts\/([^/]+)(.*)$/.exec(path); if (!worker) throw Error(`unexpected fixture path ${path}`);
    const own = state.scripts.get(worker[1]);
    if (!own) return script(worker[1], worker[2]);
    const first = Object.fromEntries(scriptFields.map(key => [key, state[key]]));
    Object.assign(state, own);
    try { return await script(worker[1], worker[2]); }
    finally { state.scripts.set(worker[1], Object.fromEntries(scriptFields.map(key => [key, state[key]]))); Object.assign(state, first); }
  async function script(name, suffix) {
    if (suffix === '/assets-upload-session') {write(method,path,body);return ok({jwt:'fixture-upload-jwt',buckets:[Object.values(body.manifest).map(x => x.hash)]});}
    if (suffix === '/settings' && method === 'PATCH') {
      if (!state.version) return missing();
      const id = randomUUID(), {annotations,bindings = state.settings.bindings,...runtime} = body;
      const version = structuredClone(state.version);
      version.id = id;
      delete version.annotations;
      if (annotations) version.annotations = annotations;
      version.resources.bindings = structuredClone(bindings);
      Object.assign(version.resources.script_runtime,runtime);
      state.content.set(id,state.content.get(state.version.id));
      state.version = version; state.versions.unshift(version);
      state.deployments.unshift({id:randomUUID(),versions:[{version_id:id,percentage:100}]});
      delete state.settings.annotations;
      Object.assign(state.settings,body,{bindings:structuredClone(bindings)});
      write(method,path,body); return ok(state.settings);
    }
    if (suffix === '/settings') return state.settings ? ok(state.settings) : missing();
    // A version's own modules, as uploaded, with its entry module named in a header.
    if (suffix === '/content/v2' && method === 'GET') {
      const content = state.content.get(url.searchParams.get('version')); if (!content) return missing();
      const data = new FormData(); for (const file of content.files) data.set(file.path,new Blob([file.bytes],{type:file.type}),file.path);
      const response = new Response(data);
      return new Response(response.body,{headers:{'content-type':response.headers.get('content-type'),'cf-entrypoint':content.entry}});
    }
    // A version upload (Versions API) is not deployed; settings and secrets show the newest version, as the provider does.
    if (suffix === '/versions' && method === 'POST') {
      const meta = JSON.parse(await body.get('metadata').text()), current = state.versions[0];
      if (!meta.keep_assets) throw Error('fixture version uploads keep assets');
      const bindings = [];
      for (const item of meta.bindings) {
        const held = current.resources.bindings.find(row => row.name === item.name);
        if (item.type === 'inherit' && !held) return Response.json({success:false,errors:[{code:10021,message:`binding ${item.name} cannot be inherited`}]},{status:400});
        bindings.push(item.type === 'inherit' ? structuredClone(held) : item.type === 'secret_text' ? {name:item.name,type:'secret_text'} : item);
      }
      const values = new Map(state.secrets.map(row => [row.name,row.value]));
      for (const item of meta.bindings.filter(x => x.type === 'secret_text')) values.set(item.name,item.text);
      state.secrets = bindings.filter(row => row.type === 'secret_text').map(row => ({name:row.name,value:values.get(row.name)}));
      const files = await Promise.all([...body].filter(([path]) => path !== 'metadata').map(async ([path,file]) => ({path,type:file.type,bytes:Buffer.from(await file.arrayBuffer())})));
      const id = randomUUID();
      const version = {id,annotations:meta.annotations,resources:{bindings,script:{etag:hash(files.map(({path,bytes}) => ({path,sha256:hash(bytes)}))),handlers:structuredClone(current.resources.script.handlers)},script_runtime:{compatibility_date:meta.compatibility_date,compatibility_flags:meta.compatibility_flags}}};
      state.content.set(id,{entry:meta.main_module,files});
      state.versions = [version,...state.versions]; state.settings.bindings = structuredClone(bindings);
      write(method,path,{bindings:bindings.map(x => ({name:x.name,type:x.type}))}); return ok(version);
    }
    if (suffix === '/deployments' && method === 'POST') {
      const version = state.versions?.find(x => x.id === body.versions?.[0]?.version_id);
      if (!version || body.versions.length !== 1 || body.versions[0].percentage !== 100) return Response.json({success:false,errors:[{code:10000,message:'unknown version'}]},{status:400});
      state.version = version; state.settings.bindings = structuredClone(version.resources.bindings); state.deployments = [{id:randomUUID(),versions:[{version_id:version.id,percentage:100}]},...state.deployments];
      write(method,path,body); return ok({id:state.deployments[0].id});
    }
    if (suffix === '/deployments') return ok({deployments:state.deployments});
    if (suffix === '/versions') return ok({items:(state.versions ?? []).map(({id}) => ({id}))});
    if (suffix.startsWith('/versions/')) return ok(state.versions?.find(x => x.id === suffix.slice('/versions/'.length)) ?? state.version);
    if (suffix === '/secrets' && method === 'PUT') { state.secrets = [...state.secrets.filter(x => x.name !== body.name),{name:body.name,value:body.text}]; write(method,path,{name:body.name}); secretVersion(); return ok({name:body.name,type:'secret_text'}); }
    if (suffix.startsWith('/secrets/') && method === 'DELETE') { const before = state.secrets.length; state.secrets = state.secrets.filter(x => x.name !== suffix.slice('/secrets/'.length)); if (before === state.secrets.length) return missing(); write(method,path); secretVersion(); return ok(null); }
    if (suffix === '/secrets') return ok(state.secrets.map(x => ({name:x.name,type:'secret_text'})));
    if (suffix === '/schedules') { if (method === 'GET') return ok({schedules:state.schedules});state.schedules=body;write(method,path,body);return ok({schedules:body}); }
    if (suffix === '/subdomain') { if (method === 'GET') return ok({enabled:state.subdomain}); state.subdomain=body.enabled;write(method,path,body);return ok(body); }
    if (suffix === '' && method === 'DELETE') {
      if (!state.settings) return missing();
      state.settings = null; state.version = null; state.versions = []; state.deployments = []; state.secrets = []; state.schedules = [];
      state.namespaces = state.namespaces.filter(x => x.script !== name); write(method,path); return ok(null);
    }
    if (suffix === '' && method === 'PUT') {
      const meta = JSON.parse(await body.get('metadata').text());
      if (workersSettings?.free_tier === true && meta.limits?.cpu_ms !== undefined) {
        return Response.json({success:false,errors:[{code:10021,message:'Custom CPU limits require Workers Paid'}]},{status:400});
      }
      // Held secrets carry over through keep_bindings or by name; as on Cloudflare, a plain binding over a kept one is refused.
      const kept = state.secrets.filter(row => meta.keep_bindings?.includes('secret_text') || meta.bindings.some(x => x.type === 'inherit' && x.name === row.name));
      const clash = meta.bindings.find(x => !['inherit','secret_text'].includes(x.type) && kept.some(row => row.name === x.name));
      if (clash) return Response.json({success:false,errors:[{code:10053,message:`Binding name '${clash.name}' already in use. Please use a different name and try again.`}]},{status:400});
      state.secrets = kept.filter(row => !meta.bindings.some(x => x.type === 'secret_text' && x.name === row.name));
      for (const item of meta.bindings.filter(x => x.type === 'secret_text')) state.secrets.push({name:item.name,value:item.text});
      const bindings = [...meta.bindings.filter(x => !['inherit','secret_text'].includes(x.type)), ...state.secrets.map(({name}) => ({name,type:'secret_text'}))];
      state.settings = {...meta,bindings,migration_tag:meta.migrations?.new_tag ?? state.settings?.migration_tag};
      if (workersSettings?.free_tier === false) state.settings.usage_model ??= 'standard';
      for (const klass of meta.migrations?.new_sqlite_classes ?? []) state.namespaces.push({id:randomUUID().replaceAll('-',''),class:klass,script:name,use_sqlite:true});
      const files = await Promise.all([...body].filter(([path]) => path !== 'metadata').map(async ([path,file]) => ({path,type:file.type,bytes:Buffer.from(await file.arrayBuffer())})));
      const modules = files.map(({path,bytes}) => ({path,sha256:hash(bytes)}));
      const id = randomUUID();state.content.set(id,{entry:meta.main_module,files});
      state.version={id,...(meta.annotations ? {annotations:meta.annotations} : {}),resources:{bindings,script:{etag:hash(modules),handlers:structuredClone(state.uploadHandlers)},script_runtime:{compatibility_date:meta.compatibility_date,compatibility_flags:meta.compatibility_flags ?? [],...(meta.limits === undefined ? {} : {limits:meta.limits})}}};state.versions=[state.version,...(state.versions ?? [])];state.deployments=[{id:randomUUID(),versions:[{version_id:id,percentage:100}]},...state.deployments];
      write(method,path,{bindings:bindings.map(x => ({name:x.name,type:x.type}))});return ok({id:name,deployment_id:id});
    }
    throw Error(`unexpected fixture ${method} ${path}`);
  }
  };
  return {accountId,token,state,fetch,close(){for(const row of state.databases) row.db.close();}};
}
