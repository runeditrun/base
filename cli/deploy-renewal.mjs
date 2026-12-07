import { renewalExpiry, renewalReserveMs } from './renewal-contract.mjs';
import { refuse, RerError } from './errors.mjs';

function replacement(record, signal) {
 return new Promise((resolve, reject) => {
  const stopped = () => finish(new RerError('credential_renewal', 'The credential exchange stopped. Run the same deploy again to continue from confirmed migrations.', 1));
  const receive = message => {
   if (message?.type === 'rer-deploy-stop') stopped();
   if (message?.type === 'rer-deploy-lease') finish(undefined, message);
  };
  function finish(error, lease) {
   process.off('message', receive);
   process.off('disconnect', stopped);
   signal?.removeEventListener('abort', stopped);
   if (error) reject(error); else resolve(lease);
  }
  process.on('message', receive);
  process.once('disconnect', stopped);
  signal?.addEventListener('abort', stopped, { once:true });
  if (!process.connected || signal?.aborted) return stopped();
  process.send({type:'rer-deploy-renew',record}, error => { if (error) stopped(); });
 });
}

// Only the managed child has the wrapper's IPC channel. Its build has already
// finished. Keep the same artifact, plan, provisioned resources and deploy lock.
export function deployRenewal({env, signal, checkSource, addSecret}) {
 let deadline = Date.parse(process.env[renewalExpiry]);
 if (!process.connected || !Number.isFinite(deadline)) return;
 const account = env.CLOUDFLARE_ACCOUNT_ID;
 let target, applied = 0;
 return {
  token: () => env.CLOUDFLARE_API_TOKEN,
  continuity(identity) {
   if (identity.accountId !== account) throw refuse('The deploy target differs from its leased Cloudflare account.');
   target = identity;
  },
  applied() { applied++; },
  due: () => applied > 0 && deadline - Date.now() <= renewalReserveMs,
  async refresh(progress) {
   signal?.throwIfAborted();
   const record = {version:1, ...progress, applied, target, expiresAt:new Date(deadline).toISOString()};
   const lease = await replacement(record, signal);
   signal?.throwIfAborted();
   if (typeof lease.credential !== 'string' || !lease.credential || !(Date.parse(lease.expiresAt) > Date.now()))
    throw refuse('The replacement credential was unavailable when the deploy resumed.');
   await checkSource(target, progress);
   addSecret(lease.credential);
   env.CLOUDFLARE_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN = lease.credential;
   deadline = Date.parse(lease.expiresAt);
   applied = 0;
  },
 };
}

// Migrations already committed under an earlier lease stay committed; the pause publishes nothing.
export function pausedSourceRefusal(changed, { confirmed, total }) {
 const named = changed.length > 10 ? `${changed.slice(0, 10).join(', ')} and ${changed.length - 10} more` : changed.join(', ');
 const reason = changed.length ? `these tracked files have changes that are not committed: ${named}` : 'the checkout is no longer at the source commit being deployed';
 return refuse(`The managed deploy stopped at its pause: ${reason}. ${confirmed} of ${total} migrations are confirmed and nothing was published. `
  + `${changed.length ? 'Commit or discard those changes' : 'Check out the intended commit'}, then run the same command again; it continues from the confirmed migrations.`);
}
