import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { nativePutBack, nativeVersionUpdate } from '../native-version.mjs';
import { ownerPutBack } from '../owner-put-back.mjs';
import { checkWorkerIdentity, readOwnerState, writeOwnerState } from '../owner.mjs';
import { cloudflare } from '../provider.mjs';

const accountId = 'a'.repeat(32), worker = 'lamp-production', database = randomUUID();
const target = {accountId, project:'just-every/lamp', environment:'production', worker};

// A Cloudflare account at the network edge: versions, deployments and the script-level
// settings, which (as Cloudflare does) follow the latest upload, not what serves.
function account() {
  const versions = new Map(), deployments = [], writes = [];
  const versionRefusals = new Map(), reads = [];
  const fail = {};
  const version = (fingerprint, d1 = database) => {
    const id = randomUUID();
    versions.set(id, {id, annotations:{'workers/message':`rer-deploy:${fingerprint}`}, resources:{script:{etag:`etag-${fingerprint}`},
      bindings:[{type:'plain_text', name:'RER_DEPLOY_FINGERPRINT', text:fingerprint}, {type:'d1', name:'DB', id:d1}, {type:'secret_text', name:'SESSION_SECRET'}]}});
    latest = id;
    return id;
  };
  let latest;
  const deploy = id => { deployments.unshift({id:randomUUID(), versions:[{version_id:id, percentage:100}]}); };
  const versionAPI = cloudflare({accountId, token:'fixture-token', fetch:async url => {
    const id = url.split('/').at(-1);
    const result = versions.get(id);
    const refusal = versionRefusals.get(id)?.() ?? (result ? undefined : {status:404, code:10007});
    const status = refusal?.status ?? 200;
    reads.push({id, status, activations:writes.length});
    return Response.json(refusal ? {success:false, errors:[{code:refusal.code}]} : {success:true, result}, {status});
  }});
  const api = {accountId, async request(path, options = {}) {
    const method = options.method ?? 'GET';
    if (fail[method + ' ' + path]) {
      const f = fail[method + ' ' + path];
      delete fail[method + ' ' + path];
      if (f.apply) { writes.push(options.body); deploy(options.body.versions[0].version_id); }
      if (f.then) Object.assign(fail, f.then);
      throw Object.assign(new Error('injected'), f.error);
    }
    if (path === `/workers/scripts/${worker}/deployments` && method === 'GET') return {deployments};
    if (path === `/workers/scripts/${worker}/deployments` && method === 'POST') { writes.push(options.body); deploy(options.body.versions[0].version_id); return {id:deployments[0].id}; }
    const read = path.match(/\/versions\/([0-9a-f-]+)$/);
    if (read) return versionAPI.request(path, options);
    if (path === `/workers/scripts/${worker}/versions`) return {items:[...versions.keys()].reverse().map(id => ({id}))};
    if (path === `/workers/scripts/${worker}/settings`) return {bindings:versions.get(latest).resources.bindings};
    throw new Error(`unexpected ${method} ${path}`);
  }, async list() { return []; }};
  return {api, versions, deployments, writes, versionRefusals, reads, fail, version, deploy};
}

async function installed(t) {
  const cf = account();
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'native-version-'))); t.after(() => rm(dir, {recursive:true, force:true}));
  const statePath = join(dir, 'production.json');
  // The installed version is the one rer made retiring the setup token: the build binding, no upload message.
  const first = cf.version('fp-first-0001'); cf.deploy(first);
  const v = cf.versions.get(first);
  v.annotations = {'workers/triggered_by':'secret'};
  await writeOwnerState(statePath, {version:1, kind:'rer-deploy-owner-state', ...target, owned:{worker:{status:'created'}, d1:{'lamp-production-db':{status:'created', id:database}}, r2:{}, kv:{}, queues:{}},
    receipt:{origin:'https://status-app.example.com', source:{sha:'1'.repeat(40)}, fingerprint:'fp-first-0001', provider:{versionId:first, deploymentId:cf.deployments[0].id, etag:v.resources.script.etag}}});
  const common = {api:cf.api, target, statePath, readbackMs:1000, sleep:async () => {}, notice:() => {}};
  const update = (fingerprint, extra = {}) => nativeVersionUpdate({...common, fingerprint, receipt:{origin:'https://status-app.example.com', source:{sha:'2'.repeat(40)}},
    upload:async () => cf.version(fingerprint), ...extra});
  return {cf, statePath, first, common, update};
}

test('an existing installation updates in place, settles interruptions, puts back on the same D1 and refuses another installation', async t => {
  await t.test('the owner kit detaches only authenticated additions and records the new deployment of the prior version', async t => {
    const {cf, statePath, first, common} = await installed(t);
    const state = await readOwnerState(statePath, target);
    const queue = {name:`${worker}-checks`, id:randomUUID().replaceAll('-', ''), binding:'CHECKS'};
    const consumer = {consumer_id:randomUUID().replaceAll('-', ''), type:'worker', script_name:worker};
    const path = `/queues/${queue.id}`, detached = [];
    let attached = [consumer];
    const api = {...cf.api, async request(route, options) {
      if (route === path) return {queue_id:queue.id, queue_name:queue.name};
      if (route === `${path}/consumers`) return attached;
      if (route === `${path}/consumers/${consumer.consumer_id}` && options.method === 'DELETE') {
        attached = [];
        detached.push(route);
        return null;
      }
      return cf.api.request(route, options);
    }};
    const d1 = [{name:`${worker}-db`, binding:'DB', id:database}];
    const prior = {...state.receipt, config:{vars:{},queues:{consumers:[]}}, resources:{d1,queues:[]}, migrations:[]};
    const fingerprint = 'fp-trial-0002', trial = cf.version(fingerprint);
    cf.deploy(trial);
    const provider = {versionId:trial, deploymentId:cf.deployments[0].id, etag:cf.versions.get(trial).resources.script.etag};
    state.owned.queues[queue.name] = {status:'created',id:queue.id};
    state.receipt = {...prior, fingerprint, provider, previous:prior,
      resources:{d1,queues:[queue]}, config:{vars:{},queues:{consumers:[{queue:queue.name}]}}};
    const restore = () => ownerPutBack({...common, api, versionId:first});
    state.receipt.migrations = [{binding:'DB', history:[{name:'next.sql'}]}];
    await writeOwnerState(statePath, state);
    await assert.rejects(restore(), /put-back-migrations-changed/);
    state.receipt.migrations = [];
    await writeOwnerState(statePath, state);
    // Legacy receipts cannot tell an upload from a same-name secret successor.
    await assert.rejects(restore(), {code:'put-back-settings-unverified'});
    // A pin can also advance provider while retaining both the original
    // acknowledgement and the prior slot. No provider write may follow.
    state.receipt.settingsInheritance = {from:first, to:randomUUID()};
    await writeOwnerState(statePath, state);
    await assert.rejects(restore(), {code:'put-back-settings-unverified'});
    state.receipt.settingsInheritance = {from:first, to:trial};
    await writeOwnerState(statePath, state);
    consumer.script_name = 'unrelated-worker';
    await assert.rejects(restore(), /put-back-queue-consumer-conflict/);
    assert.deepEqual([detached, cf.writes], [[], []]);
    consumer.script_name = worker;
    // The recorded version deployed again in Cloudflare is still the one to go back from, while the history holds its recorded deployment.
    cf.deploy(trial);
    const [recordedDeployment] = cf.deployments.splice(1, 1);
    await assert.rejects(restore(), /put-back-serving-deployment-changed/);
    cf.deployments.splice(1, 0, recordedDeployment);
    const restored = await restore();
    assert.deepEqual(detached, [`${path}/consumers/${consumer.consumer_id}`]);
    assert.equal(restored.receipt.provider.versionId, first);
    assert.equal(restored.receipt.provider.deploymentId, cf.deployments[0].id);
    assert.notEqual(restored.receipt.provider.deploymentId, prior.provider.deploymentId);
    assert.equal((await restore()).unchanged, true);
    assert.equal(cf.writes.length, 1);
    assert.deepEqual((await readOwnerState(statePath, target)).owned.queues, state.owned.queues);
  });

  await t.test('a fresh version becomes readable before activation and can be put back across interruptions', async t => {
    const {cf, statePath, first, common, update} = await installed(t);
    const prepared = [];
    const fingerprint = 'fp-next-0002';
    let uploaded, uploads = 0;
    const receipt = await update(fingerprint, {
      prepare:async served => prepared.push(served.versionId),
      upload:async () => {
        uploads++;
        uploaded = cf.version(fingerprint);
        cf.versionRefusals.set(uploaded, () => {
          cf.versionRefusals.delete(uploaded);
          return {status:404, code:100146};
        });
        return {versionId:uploaded, inheritedFrom:first};
      },
    });
    assert.deepEqual(prepared, [first]);
    assert.equal(uploads, 1);
    assert.equal(receipt.provider.versionId, uploaded);
    assert.deepEqual(cf.reads.filter(row => row.id === uploaded).map(({status, activations}) => [status, activations]),
      [[404, 0], [200, 0], [200, 1]]);
    assert.equal(cf.deployments.length, 2);
    assert.notEqual(receipt.provider.versionId, first);
    assert.equal(receipt.previous.provider.versionId, first);
    assert.equal(receipt.source.sha, '2'.repeat(40));
    const state = await readOwnerState(statePath, target);
    assert.equal(state.versionUpdate, undefined);
    // The custody check rer signin and later deploys run accepts the serving Worker.
    assert.equal((await checkWorkerIdentity(cf.api, worker, state, async () => {})).versionId, receipt.provider.versionId);

    // The target serves, but we lose both the activation response and the first readback.
    const restore = () => nativePutBack({...common, versionId:first});
    cf.fail[`POST /workers/scripts/${worker}/deployments`] = {apply:true, error:{status:500}, then:{[`GET /workers/scripts/${worker}/deployments`]:{error:{status:400}}}};
    await assert.rejects(restore(), /injected/);
    assert.equal((await readOwnerState(statePath, target)).versionUpdate.versionId, first);
    assert.equal(cf.deployments[0].versions[0].version_id, first);
    const count = cf.deployments.length;
    const back = await restore();
    assert.equal(back.unchanged, true);
    assert.equal(back.provider.versionId, first);
    assert.notEqual(back.provider.deploymentId, receipt.previous.provider.deploymentId);
    assert.equal(back.source.sha, '1'.repeat(40));
    assert.equal(back.previous.provider.versionId, receipt.provider.versionId);
    // Even a retry after the journal has been cleared must leave the restored deployment intact.
    assert.equal((await restore()).unchanged, true);
    assert.equal(cf.deployments.length, count);
    assert.deepEqual(cf.writes.map(body => body.versions), [[{version_id:receipt.provider.versionId, percentage:100}], [{version_id:first, percentage:100}]]);
    await assert.rejects(nativePutBack({...common, versionId:randomUUID()}), error => error.code === 'unrecorded-version');
    const after = await readOwnerState(statePath, target);
    assert.equal(after.versionUpdate, undefined);
    assert.equal(after.receipt.provider.deploymentId, cf.deployments[0].id);
    assert.equal((await checkWorkerIdentity(cf.api, worker, after, async () => {})).versionId, first);

    // Switch back using the other ID. Lose the deployment read after journaling, before the POST.
    const resume = check => nativePutBack({...common, versionId:receipt.provider.versionId, check});
    await assert.rejects(resume((candidate, served) => {
      if (served) cf.fail[`GET /workers/scripts/${worker}/deployments`] = {error:{status:400}};
    }), /injected/);
    assert.equal((await readOwnerState(statePath, target)).versionUpdate.versionId, receipt.provider.versionId);
    assert.equal(cf.deployments.length, count);
    assert.equal((await resume()).provider.versionId, receipt.provider.versionId);
    assert.equal(cf.deployments.length, count + 1);
  });

  await t.test('an interrupted update is settled by the next run: an activation that landed is recorded, one that did not starts again', async t => {
    const {cf, statePath, first, update, common} = await installed(t);
    // The activation lands, its response is lost and the readback is refused: the run stops.
    cf.fail[`POST /workers/scripts/${worker}/deployments`] = {apply:true, error:{status:500}, then:{[`GET /workers/scripts/${worker}/deployments`]:{error:{status:400}}}};
    await assert.rejects(update('fp-next-0002'), /injected/);
    const journal = (await readOwnerState(statePath, target)).versionUpdate;
    assert.equal(journal.previous.provider.versionId, first);
    const serving = cf.deployments[0].versions[0].version_id;
    assert.equal(journal.versionId, serving);
    // Rerun with the same build: the landed activation is adopted; nothing new is uploaded or activated.
    const uploads = cf.versions.size, writes = cf.writes.length;
    const adopted = await update('fp-next-0002');
    assert.equal(adopted.unchanged, true);
    assert.equal(adopted.provider.versionId, serving);
    assert.equal(cf.versions.size, uploads);
    assert.equal(cf.writes.length, writes);
    await assert.rejects(nativePutBack({...common, versionId:first}), {code:'put-back-settings-unverified'});
    assert.equal(cf.writes.length, writes);

    // Stopped after the upload, before activation: the next run starts from the version that serves.
    await assert.rejects(update('fp-third-0003', {upload:async () => { cf.version('fp-third-0003'); throw new Error('stopped'); }}), /stopped/);
    assert.equal(cf.deployments[0].versions[0].version_id, serving);
    const done = await update('fp-third-0003');
    assert.equal(done.previous.provider.versionId, serving);
    assert.equal(cf.deployments[0].versions[0].version_id, done.provider.versionId);
  });

  await t.test('missing, inaccessible, or mismatched versions and other installations are refused before activation', async t => {
    const {cf, statePath, update, common} = await installed(t);
    const stranger = cf.version('fp-other-9999'); cf.deploy(stranger);
    const before = await readFile(statePath, 'utf8'), uploads = cf.versions.size;
    await assert.rejects(update('fp-next-0002'), error => error.code === 'owned-resource-replaced');
    await assert.rejects(nativePutBack({...common, versionId:stranger}), error => error.code === 'owned-resource-replaced');
    assert.equal(await readFile(statePath, 'utf8'), before);
    assert.equal(cf.versions.size, uploads);

    const fresh = await installed(t);
    await assert.rejects(nativePutBack({...fresh.common, versionId:randomUUID()}), error => error.code === 'no-recorded-version');
    for (const {refusal, wrongId, expected, waits} of [
      {refusal:{status:404, code:100146}, expected:{code:'uploaded-worker-timeout'}, waits:true},
      {refusal:{status:404, code:10007}, expected:{code:'uploaded-worker-timeout'}, waits:true},
      {refusal:{status:404, code:10000}, expected:/provider-http-404/},
      {refusal:{status:403, code:10000}, expected:/token-scope-missing-workers/},
      {wrongId:true, expected:/invalid-active-version/},
    ]) {
      let uploaded, now = 0;
      await assert.rejects(fresh.update('fp-next-0002', {
        clock:() => now,
        sleep:async ms => { now += ms; },
        upload:async () => {
          uploaded = fresh.cf.version('fp-next-0002');
          if (refusal) fresh.cf.versionRefusals.set(uploaded, () => refusal);
          if (wrongId) fresh.cf.versions.get(uploaded).id = randomUUID();
          return uploaded;
        },
      }), expected);
      const reads = fresh.cf.reads.filter(row => row.id === uploaded);
      if (waits) assert.ok(reads.length > 1);
      else assert.equal(reads.length, 1);
      assert.equal(fresh.cf.writes.length, 0);
      assert.equal(fresh.cf.deployments[0].versions[0].version_id, fresh.first);
    }
    // Every reason to refuse is found before the installation's data is migrated, and the record stays as it was.
    const recorded = await readFile(fresh.statePath, 'utf8'), migrated = [];
    const prepare = async served => { migrated.push(served.versionId); };
    await assert.rejects(fresh.update('fp-next-0002', {prepare, upload:async () => fresh.cf.version('fp-next-0002', randomUUID())}),
      {code:'database-changed', fullDeploy:true});
    const settings = () => { throw new Error('different import settings'); };
    await assert.rejects(fresh.update('fp-next-0002', {prepare, check:(candidate, served) => served && settings()}), {message:'different import settings', fullDeploy:true});
    await assert.rejects(fresh.update('fp-next-0002', {prepare, check:settings}), {message:'different import settings', fullDeploy:true});
    assert.deepEqual(migrated, []);
    assert.equal(fresh.cf.writes.length, 0);
    assert.equal(await readFile(fresh.statePath, 'utf8'), recorded);
    // An update that stops while migrating stays journaled for the next run.
    await assert.rejects(fresh.update('fp-next-0002', {prepare:async () => { throw new Error('stopped'); }}), /stopped/);
    const pending = await readFile(fresh.statePath, 'utf8');
    await assert.rejects(nativePutBack({...fresh.common, versionId:randomUUID()}), {code:'unsettled-deploy'});
    assert.equal(await readFile(fresh.statePath, 'utf8'), pending);
    assert.equal(fresh.cf.writes.length, 0);
    // Another deployment of even the same version during upload must win.
    await assert.rejects(fresh.update('fp-race-0003', {prepare, upload:async () => {
      fresh.cf.deploy(fresh.first);
      return fresh.cf.version('fp-race-0003');
    }}), error => error.code === 'owned-resource-replaced');
    assert.deepEqual(migrated, []);
    assert.equal(fresh.cf.writes.length, 0);
    assert.equal(fresh.cf.deployments[0].versions[0].version_id, fresh.first);
    await writeFile(fresh.statePath, '{}');
    await assert.rejects(fresh.update('fp-next-0002'), /invalid-owner-state/);
  });
});
