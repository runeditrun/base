import { spawn } from 'node:child_process';
import { subscribe } from 'node:diagnostics_channel';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

// The harness starter runs in this process and starts each agent session as one
// of these commands. Its other children are short checks.
const sessions = ['agent_pool.py', 'run-pass.sh'];

/** While a session runs, the Mac does not idle-sleep if the owner chose that.
 * caffeinate follows the session's process and ends with it. It stays in the
 * helper's process group, so launchd also ends it when the helper dies. The
 * choice is read as each session starts.
 */
export function keepSessionsAwake(settings, caffeinate = '/usr/bin/caffeinate') {
 subscribe('child_process', ({ process: child }) => child.once('spawn', async () => {
  if (!child.spawnargs.some(arg => sessions.includes(basename(arg)))) return;
  try {
   const { awakeConsent } = JSON.parse(await readFile(join(dirname(settings), 'state.json'), 'utf8'));
   if (awakeConsent !== true) return;
   const awake = spawn(caffeinate, ['-i', '-w', String(child.pid)], { stdio: 'ignore' });
   awake.once('error', failed);
   awake.unref();
  } catch (error) { failed(error); }
 }));
}
const failed = error => console.error(`This computer can go to sleep during this agent session: ${error.code ?? error.name}.`);
