import { rerInvocation } from '../onboarding/rer-invocation.mjs';
// Read-only view of the shared server registry that every pinned dispatcher
// writes (RER_SERVERS_DIR, else servers/ in RER_HOME or the account's ~/.rer).
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { alive } from '../modules/job-queue/identity.mjs';
import { rerHome } from '../cli/rer-home.mjs';

export const serversDirectory = (env = process.env) => resolve(env.RER_SERVERS_DIR ?? join(rerHome(env), 'servers'));

export async function liveServers(env = process.env) {
 let state;
 try { state = JSON.parse(await readFile(join(serversDirectory(env), 'state.json'), 'utf8')); }
 catch (error) { if (error.code === 'ENOENT') return []; throw error; }
 const live = [];
 for (const record of state.running ?? []) {
  // An identity that cannot be verified is kept, as the dispatchers keep it.
  let running = true;
  try { running = await alive(record.owner); } catch {}
  if (running) live.push(record);
 }
 return live;
}

export const stopCommand = record => `${rerInvocation()} ${record.mode} --stop --cwd ${JSON.stringify(record.checkout)}`;
