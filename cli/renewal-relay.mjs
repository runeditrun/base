import { renewalExpiry } from './renewal-contract.mjs';

export function managedDeployIpc(options) {
 return options.verb === 'deploy' && process.connected && Number.isFinite(Date.parse(process.env[renewalExpiry])) &&
  !options.help && !options.dryRun && !options.site && !options.demo && options.platform !== 'container' &&
  !options.expectRelease && !options.remove && !options.setSecret && !options.unsetSecret && !options.rotateSecret &&
  !options.reopenInstallationKey && !options.versionOnly && !options.putBack && !options.forwarded?.length;
}

// Carry the lease exchange across an intervening rer process. Each end can
// use the same IPC connection for its own commands without forwarding them.
export function relayDeployLease(child, { addSecret } = {}) {
 const close = () => {
  child.off('message', request);
  child.off('disconnect', close);
  process.off('message', reply);
  process.off('disconnect', close);
  if (child.connected) child.disconnect();
 };
 const sent = error => { if (error) close(); };
 const request = message => {
  if (message?.type !== 'rer-deploy-renew') return;
  if (process.connected) process.send(message, sent);
  else close();
 };
 const reply = message => {
  if (message?.type !== 'rer-deploy-lease' && message?.type !== 'rer-deploy-stop') return;
  if (typeof message.credential === 'string') addSecret?.(message.credential);
  if (child.connected) child.send(message, sent);
  else close();
 };
 if (process.connected && child.connected) {
  child.on('message', request);
  child.once('disconnect', close);
  process.on('message', reply);
  process.once('disconnect', close);
 } else close();
 return close;
}
