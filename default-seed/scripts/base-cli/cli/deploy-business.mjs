import { loadState, deviceCredentialHandle } from './business/state.mjs';
import { createCredentialStore } from './business/keychain.mjs';
import { Api } from './business/api.mjs';
import { mcpClient } from './business/questions.mjs';

// Pin the pairing and share one handover between owner identity and relay mail
// for this deploy. Neither a dry run nor a deploy that needs no facts reads it.
export function deployBusiness(signal) {
 let state, credential, handover;
 const pairing = () => state ??= loadState();
 const deviceCredential = () => credential ??= pairing().then(business => {
  if (business?.origin && business.businessId && business.executorId && !business.revoked) {
   return createCredentialStore().get(deviceCredentialHandle(business));
  }
 });
 const readHandover = () => handover ??= (async () => {
  const business = await pairing(), key = await deviceCredential();
  if (!key) return;
  const timeout = AbortSignal.timeout(55_000);
  const door = await mcpClient(new Api(business.origin, key), business, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  return { door, result: await door.call('read_handover') };
 })();
 // The Business's tool door alone, for a deploy step that calls one tool (deploy-turnstile.mjs).
 let client;
 const door = () => client ??= (async () => {
  const business = await pairing(), key = await deviceCredential();
  if (!key) throw Object.assign(Error('this computer is not connected to a Business'), { plain: true });
  const timeout = AbortSignal.timeout(55_000);
  return mcpClient(new Api(business.origin, key), business, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
 })();
 return { pairing, deviceCredential, readHandover, door };
}
