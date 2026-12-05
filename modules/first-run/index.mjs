import { captureFirstRun } from './capture.mjs';
import { applyStarter, starterPlan } from './starter.mjs';
import { createFirstRun } from '../portability/first-run-rows.mjs';

async function digest(text) {
 const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
 return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function withFirstRun(worker, { content, apply, starter, binding = 'DB' }) {
 if (!starter && (!content || typeof content !== 'object')) return worker;
 const plan = starter && starterPlan(starter);
 const runs = new WeakMap();
 async function once(env, db) {
  await db.prepare(createFirstRun).run();
  if (plan) return applyStarter(db, plan);
  const hash = await digest(JSON.stringify(content));
  if (!await db.prepare('SELECT 1 FROM rer_first_run WHERE hash = ?').bind(hash).first()) {
   const capture = captureFirstRun(db);
   await apply({...env, [binding]: capture.binding}, content);
   await capture.seal(hash, db.prepare('INSERT OR IGNORE INTO rer_first_run(hash, applied_at) VALUES (?, ?)').bind(hash, new Date().toISOString()));
  }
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
