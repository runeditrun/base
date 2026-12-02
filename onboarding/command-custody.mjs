import { groupState, stopGroup } from './owned-group.mjs';

// A command rer spawned `detached` leads its own process group (pgid = its PID).
// Custody is that group, pinned at launch: exit/close ends output capture, but
// the group's other members stay rer's until the group is empty. Once the group
// is seen empty it is retired, so a later stop never signals a reused ID.
export function commandCustody(child) {
 const pgid = child.pid;
 if (!Number.isSafeInteger(pgid) || pgid < 2 || !['darwin', 'linux'].includes(process.platform)
  || child.exitCode != null || child.signalCode != null) return;
 let retired = false, stopping, inspectionError;
 child.once('exit', () => {
  try { if (groupState(pgid) === 'gone') retired = true; }
  catch (error) { inspectionError = error; }
 });
 return { stop() {
  if (inspectionError) return Promise.reject(inspectionError);
  stopping ??= retired ? Promise.resolve() : stopGroup(pgid).finally(() => { retired = true; });
  return stopping;
 } };
}
