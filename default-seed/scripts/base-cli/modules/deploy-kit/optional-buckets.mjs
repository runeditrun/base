import { importDoorSource } from './pairing-inputs.mjs';
import { resourceKinds } from './resources.mjs';

/* A bucket declared `"optional": true` is one the app also runs without: Cloudflare asks for a payment card before an
 * account can use R2. The key never enters the plan that is deployed, so declaring a bucket optional changes neither the
 * plan nor the fingerprint of an installation that has it. */

/** Cloudflare's whole answer is that this account has no R2 (10042, NotEntitled). A missing permission, any other code
 * beside it, another status and a Business's own refusal are not that answer. */
export const r2NotEnabled = ({status, businessRefusal, providerRefusal}) => status === 403 && !businessRefusal
  && providerRefusal?.errors.length > 0 && providerRefusal.errors.every(item => item.code === 10042);

function withBuckets(plan, keep) {
  if (!plan.r2.some(item => item.optional)) return {plan, leftOut:[]};
  const r2 = [], leftOut = [];
  for (const {optional, ...item} of plan.r2) if (!optional || keep(item)) r2.push(item); else leftOut.push(item.binding);
  return {plan:Object.defineProperty({...plan,r2}, importDoorSource, {value:plan[importDoorSource]}), leftOut};
}

/** The plan to deploy, and the buckets it leaves out. One this deployment recorded or its live Worker binds always stays,
 * so a deploy without R2 refuses rather than drops it. `unfinished`: an earlier upload is finished as it began, and the
 * deploy after it adds the bucket. */
export async function bucketsToDeploy(api, plan, {state, live, unfinished}) {
  const bound = [...live?.settings.bindings ?? [], ...live?.version?.resources?.bindings ?? []];
  const held = item => Object.hasOwn(state.owned.r2,item.name) || bound.some(row => row.name === item.binding);
  let enabled = true;
  if (plan.r2.some(item => item.optional && !held(item))) {
    enabled = !(live && unfinished) && await resourceKinds.r2.list(api).then(() => true, error => { if (r2NotEnabled(error)) return false; throw error; });
  }
  return withBuckets(plan, item => held(item) || enabled);
}

/** The plan as the recorded deployment has it, for a check of that deployment. */
export const deployedBuckets = (plan, {resources}) => withBuckets(plan, item => !resources || resources.r2.some(row => row.binding === item.binding)).plan;
