// Only the verified deploy process has this IPC descriptor. A checkpoint can
// ask for an exchange but cannot supply or extend a timer. The grant owner
// validates the record before suspending the work timer at a durable checkpoint.
export function renewalChannel(child, renew, { signal, checkDeadline, setDeadline, stop, mask }) {
 let pending, refused = false, refusalTimer;
 const send = message => new Promise((resolve, reject) => {
  if (!child.connected) return reject(Error('Deploy IPC closed'));
  child.send(message, error => error ? reject(error) : resolve());
 });
 async function exchange(record) {
  try {
   checkDeadline();
   const fresh = await renew(record, { signal, atCheckpoint() {
    checkDeadline();
    // Work is paused. Allow the bounded 15 s cleanup and 30 s exchange to
    // finish even if the provider expires the old credential during cleanup.
    setDeadline(Date.now() + 45_000);
   } });
   mask(fresh.credential);
   checkDeadline();
   setDeadline(Date.parse(fresh.credential_expires_at));
   checkDeadline();
   await send({ type: 'rer-deploy-lease', credential: fresh.credential, expiresAt: fresh.credential_expires_at });
  } catch {
   refused = true;
   if (signal.aborted) return;
   // Let the deploy release its lock and report the failed exchange.
   refusalTimer = setTimeout(() => stop('SIGTERM'), 3000);
   try { await send({ type: 'rer-deploy-stop' }); } catch { stop('SIGTERM'); }
  }
 }
 function request(message) {
  if (message?.type !== 'rer-deploy-renew' || pending || refused || signal.aborted) return;
  pending = exchange(message.record).finally(() => { pending = undefined; });
 }
 child.on('message', request);
 return async () => {
  child.off('message', request);
  clearTimeout(refusalTimer);
  // An exchange can have minted a lease just as the child exited. The grant
  // owner must see the exchange settle before its final cleanup.
  await pending;
 };
}
