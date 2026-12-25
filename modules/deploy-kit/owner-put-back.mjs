import { addedMigrations, checkAddedMigrations } from './put-back-migrations.mjs';
import { checkPutBackSettings, grantUploadLink, unprovenSettings } from './put-back-settings.mjs';
import { activateVersion, readVersion, servedVersion, versionText } from './native-version.mjs';
import { deploymentIdentity, ownerResourceName, readOwnerState, sameDeployment, withScopeHints, withSettledLists, withStateLock, writeOwnerState } from './owner.mjs';
import { laterDeployment } from './owner-settings.mjs';
import { definiteProviderRefusal } from './provider.mjs';
import { ownerPairingSettings } from './pairing-inputs.mjs';
import { BUSINESS_ASK } from '../business-access/setting.mjs';
import { workerConsumerScript } from './queue-consumer.mjs';
import { assert, hexId, stable, uuid } from './validation.mjs';
import { writeWithReadback } from './write-readback.mjs';

const unchanged = (before, after) => stable(before ?? null) === stable(after ?? null);
const matches = (version, receipt) => version.versionId === receipt.provider.versionId && version.etag === receipt.provider.etag
  && typeof receipt.fingerprint === 'string' && versionText(version, 'RER_DEPLOY_FINGERPRINT') === receipt.fingerprint;
const bindingIdentities = (version, type, identity = '') => version.bindings.filter(row => row.type === type)
  .map(row => [row.name, row[identity] ?? null]).sort(([a], [b]) => a.localeCompare(b));

function addedConsumers(state, prior, current) {
  assert(prior?.config && current.config && !state.owned.publicWorker && !prior.firstClaim && !current.firstClaim,
    'put-back-requires-completed-owner-receipts');
  for (const kind of ['d1', 'r2', 'kv']) {
    assert(unchanged(prior.resources[kind], current.resources[kind]), 'put-back-resource-changed');
  }
  for (const key of ['workers_dev', 'triggers', 'services', 'send_email']) {
    assert(unchanged(prior.config[key], current.config[key]), 'put-back-trigger-or-service-changed');
  }
  assert(unchanged(prior.durableObjects, current.durableObjects), 'put-back-migrations-changed');
  addedMigrations(prior.migrations, current.migrations);
  assert(prior.origin === current.origin && prior.importDoor === current.importDoor, 'put-back-origin-or-import-changed');
  for (const key of [...ownerPairingSettings, BUSINESS_ASK, 'RER_AGENT_INSTALLER_KEYS', 'MAIL_PROVIDER']) {
    assert(prior.config.vars[key] === current.config.vars[key], 'put-back-trust-or-mail-changed');
  }

  const queues = new Map(current.resources.queues.map(queue => [queue.name, queue]));
  const consumers = new Map(current.config.queues.consumers.map(consumer => [consumer.queue, consumer]));
  const priorConsumers = new Map(prior.config.queues.consumers.map(consumer => [consumer.queue, consumer]));
  for (const queue of prior.resources.queues) {
    assert(unchanged(queue, queues.get(queue.name)) && unchanged(priorConsumers.get(queue.name), consumers.get(queue.name)),
      'put-back-existing-queue-changed');
    queues.delete(queue.name);
    consumers.delete(queue.name);
  }
  return [...consumers.keys()].map(name => {
    const queue = queues.get(name), owned = state.owned.queues[name];
    assert(queue && name === ownerResourceName(state.worker, queue.binding)
      && owned?.status === 'created' && hexId(queue.id) && queue.id === owned.id, 'put-back-queue-not-owned');
    return queue;
  });
}

async function readConsumer(api, worker, queue) {
  const actual = await api.request(`/queues/${queue.id}`);
  assert(actual?.queue_id === queue.id && actual.queue_name === queue.name, 'put-back-queue-replaced');
  const path = `/queues/${queue.id}/consumers`;
  const rows = await api.request(path);
  assert(Array.isArray(rows) && rows.length <= 1
    && rows.every(row => workerConsumerScript(row) === worker && hexId(row.consumer_id)), 'put-back-queue-consumer-conflict');
  return rows[0]?.consumer_id ?? null;
}

/** Whether the prior version was activated in Cloudflare straight after the recorded deployment: nothing but that one
 * version has been deployed since. Any other history is drift. */
async function activatedOutside(api, worker, current, prior, served) {
  const rows = (await api.request(`/workers/scripts/${worker}/deployments`))?.deployments;
  if (!Array.isArray(rows) || rows[0]?.id !== served.deploymentId) return false;
  const only = (row, {versionId}) => row?.versions?.length === 1 && row.versions[0].percentage === 100 && row.versions[0].version_id === versionId;
  const at = rows.findIndex(row => row?.id === current.deploymentId);
  return at > 0 && only(rows[at], current) && rows.slice(0, at).every(row => row.id !== prior.deploymentId && only(row, prior));
}

/** Put back the prior full owner deployment. Queues stay owned, including their messages, and so do the database's
 * newer migrations and their ledger rows, once each is proven to suit the earlier Worker.
 * Journal the exact consumers before removing any, then journal activation before the POST.
 * This lets a retry finish a partial detach or adopt the exact version's new deployment ID.
 * The prior version may already serve, activated in Cloudflare: the same checks then only mend the record.
 * `root`: the checkout of the serving version, whose migration files are read. */
export async function ownerPutBack({api: provider, target, statePath, root, versionId, signal, notice, again}) {
  assert(uuid(versionId), 'invalid-put-back-version');
  const api = withSettledLists(withScopeHints(provider), {signal});
  const {worker} = target;
  return withStateLock(statePath, async () => {
    const state = await readOwnerState(statePath, target);
    const save = () => writeOwnerState(statePath, state);
    const {receipt: current, pendingPutBack: pending} = state;
    assert(current && state.owned.worker?.status === 'created' && !state.pendingUpload && !state.pendingSecret && !state.versionUpdate,
      'put-back-requires-completed-owner-deployment');
    const served = await servedVersion(api, worker);
    // The recorded version deployed again in Cloudflare is still the one to go back from.
    if (!pending && !sameDeployment(served, current.provider) && matches(served, current) && await laterDeployment(api, worker, current.provider, served)) {
      current.provider = deploymentIdentity(served);
      await save();
    }
    const currentServes = sameDeployment(served, current.provider) && matches(served, current);
    if (!pending && currentServes && served.versionId === versionId) return {receipt:current, unchanged:true};

    const prior = current.previous;
    if (!prior) throw unprovenSettings('put-back-version-not-recorded');
    assert(prior?.provider?.versionId === versionId && (!pending || pending.versionId === versionId), 'put-back-version-not-recorded');
    const priorServes = matches(served, prior) && served.deploymentId !== prior.provider.deploymentId;
    const activated = pending?.activating && priorServes;
    const outside = !activated && priorServes && await activatedOutside(api, worker, current.provider, prior.provider, served);
    assert(currentServes || activated || outside, 'put-back-serving-deployment-changed');
    const retained = priorServes ? served : await readVersion(api, worker, versionId);
    assert(matches(retained, prior), 'put-back-recorded-version-changed');
    const queues = addedConsumers(state, prior, current);
    let link = pending?.link;
    if (!activated) {
      const replaced = outside ? await readVersion(api, worker, current.provider.versionId) : served;
      assert(matches(replaced, current), 'put-back-recorded-version-changed');
      assert(unchanged(bindingIdentities(replaced, 'd1', 'id'), bindingIdentities(retained, 'd1', 'id')), 'put-back-database-bindings-changed');
      link = current.settingsInheritance ?? grantUploadLink(replaced, retained, current.fingerprint);
      await checkPutBackSettings(api, worker, link, replaced, retained);
      const kept = await checkAddedMigrations({api, worker, root, prior, current, retained});
      if (kept.length) notice?.(`Keeping ${kept.length} newer D1 migration${kept.length > 1 ? 's' : ''} and the ledger: ${kept.join(', ')}.`);
    }
    const consumers = [];
    for (const queue of queues) consumers.push({queueId:queue.id, consumerId:await readConsumer(api, worker, queue)});
    const journal = {...(pending ?? {versionId, consumers, activating:false}), ...(link ? {link} : {})};
    assert(journal.consumers.length === queues.length && consumers.every(({queueId, consumerId}, index) => {
      const recorded = journal.consumers[index];
      return recorded.queueId === queueId && (consumerId === null || consumerId === recorded.consumerId && !activated);
    }), 'put-back-queue-consumer-changed');

    let live = served;
    if (!activated) {
      state.pendingPutBack = journal;
      if (!pending) await save();
      const checkServing = async () => assert(sameDeployment(await servedVersion(api, worker), served), 'put-back-serving-deployment-changed');
      for (const [index, queue] of queues.entries()) {
        const consumerId = consumers[index].consumerId;
        if (consumerId === null) continue;
        await checkServing();
        assert(await readConsumer(api, worker, queue) === consumerId, 'put-back-queue-consumer-changed');
        await writeWithReadback(api, `/queues/${queue.id}/consumers/${consumerId}`, {method:'DELETE',step:'detaching trial Queue consumer'},
          {target:worker, read:async client => await readConsumer(client, worker, queue) === null});
      }
      for (const queue of queues) assert(await readConsumer(api, worker, queue) === null, 'put-back-queue-consumer-still-attached');
      if (outside) await checkServing();
      else {
        journal.activating = true;
        await save();
        await checkServing();
        live = await activateVersion(api, worker, retained, {signal, commands:{again}}).catch(async error => {
          // Cloudflare said no to the activation itself, so the replaced version stays. With no consumer detached nothing
          // is left to finish, and an unfinished put-back would only hold the next deploy.
          if (definiteProviderRefusal(error) && error.providerRefusal?.operation?.startsWith('POST ') && !journal.consumers.some(({consumerId}) => consumerId)
            && sameDeployment(await servedVersion(api, worker), served)) {
            delete state.pendingPutBack;
            await save();
            error.putBackRefused = true;
          }
          throw error;
        });
        assert(live.deploymentId !== prior.provider.deploymentId, 'put-back-deployment-id-unchanged');
      }
    }
    state.receipt = {...prior, provider:deploymentIdentity(live), ...(link ? {settingsInheritance:link} : {})};
    delete state.pendingPutBack;
    await save();
    if (activated) notice?.(`Recorded the interrupted put-back at deployment ${live.deploymentId}.`);
    if (outside) notice?.(`Version ${live.versionId} already serves: it was activated in Cloudflare. Recorded its deployment ${live.deploymentId}; nothing was deployed again.`);
    return {receipt:state.receipt};
  });
}
