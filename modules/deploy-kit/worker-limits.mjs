import { assert } from './validation.mjs';

/** Match native adapters: only an explicit free_tier boolean identifies the plan. Only a CPU override needs the answer;
 * for any other deploy an account that does not say is no reason to stop. `onFree` hears that the account is on Workers Free. */
export async function limitsForAccount(api, limits, signal, onFree) {
  const needed = limits?.cpu_ms !== undefined;
  if (!needed && !onFree) return limits;
  let settings;
  try { settings = await api.request('/workers/settings', {signal}); }
  catch (cause) {
    signal?.throwIfAborted();
    if (!needed) return limits;
    throw new Error('workers-plan-lookup-failed', {cause});
  }
  if (settings?.free_tier === true) onFree?.();
  if (!needed) return limits;
  assert(typeof settings?.free_tier === 'boolean', 'workers-plan-unknown');
  if (!settings.free_tier) return limits;
  const {cpu_ms, ...remaining} = limits;
  return Object.keys(remaining).length ? remaining : undefined;
}

/** What Workers Free holds a tool to: https://developers.cloudflare.com/workers/platform/limits/ */
export const freePlanNotice = crons => `This Cloudflare account is on Workers Free. A tool gets 10 ms of computing time for each request there, and Cloudflare stops one that needs more (error 1102). An account can have 5 scheduled triggers in all${crons ? `; this tool uses ${crons}` : ''}. The account's owner can choose Workers Paid in the Cloudflare dashboard under Workers & Pages.`;

const messages = new Map([
  ['workers-plan-lookup-failed', 'Cloudflare Workers settings could not be read. Check the account and API token permissions, then retry deployment.'],
  ['workers-plan-unknown', 'Cloudflare Workers settings did not identify the account plan. Confirm the plan in Cloudflare, then retry deployment.'],
  ['worker-cpu-limit-readback-mismatch', 'Cloudflare did not report the configured CPU limit for the uploaded Worker. Check the Worker settings in Cloudflare.'],
]);
export const workerLimitsMessage = code => messages.get(code);
