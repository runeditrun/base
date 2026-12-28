import { captureFirstRun } from './capture.mjs';
import { applyStarter, starterPlan } from './starter.mjs';
import { completedRestore, createFirstRun, restoredFirstRunMarker } from '../portability/first-run-rows.mjs';

async function digest(text) {
 const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
 return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function marker(db, hash) {
 return db.prepare('INSERT OR IGNORE INTO rer_first_run(hash, applied_at) VALUES (?, ?)').bind(hash, new Date().toISOString());
}

export function withFirstRun(worker, { content, apply, starter, binding = 'DB' }) {
 if (!starter && (!content || typeof content !== 'object')) return worker;
 const plan = starter && starterPlan(starter);
 const runs = new WeakMap();
 async function once(env, db) {
  await db.prepare(createFirstRun).run();
  if (plan) return applyStarter(db, plan);
  const hash = await digest(JSON.stringify(content));
  if (await db.prepare('SELECT 1 FROM rer_first_run WHERE hash IN (?, ?)').bind(hash, restoredFirstRunMarker).first()) return;
  // A restore before the first start has only its completed job. Remember it
  // here so clearing transfer history cannot bring setup content back.
  const jobs = await db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='rer_portability_jobs'").first();
  if (jobs && await db.prepare(`${completedRestore} LIMIT 1`).first()) {
   await marker(db, restoredFirstRunMarker).run();
   return;
  }
  const capture = captureFirstRun(db);
  await apply({...env, [binding]: capture.binding}, content);
  await capture.seal(hash, marker(db, hash));
 }
 function ready(env) {
  if (env.RER_DEMO === '1') return;
  const db = env[binding];
  if (!db) throw new Error(`First run requires the ${binding} D1 binding.`);
  if (!runs.has(db)) runs.set(db, once(env, db).catch(error => { runs.delete(db); throw error; }));
  return runs.get(db);
 }
 return {
  ...worker,
  async fetch(request, env, execution) { await ready(env); return worker.fetch(request, env, execution); },
  ...(worker.scheduled ? { async scheduled(controller, env, execution) { await ready(env); return worker.scheduled(controller, env, execution); } } : {}),
  ...(worker.queue ? { async queue(batch, env, execution) { await ready(env); return worker.queue(batch, env, execution); } } : {}),
  ...(worker.email ? { async email(message, env, execution) { await ready(env); return worker.email(message, env, execution); } } : {}),
 };
}
