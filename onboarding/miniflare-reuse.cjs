'use strict';
// Wrangler's local D1 commands start a new Miniflare, a workerd process, for every
// SQL execution: `wrangler d1 migrations apply --local` starts one per migration,
// about a second each on a quiet computer and over ten seconds at load 150, so a
// first setup spends minutes to tens of minutes starting workerd. rer preloads this
// file (NODE_OPTIONS --require, miniflare-reuse.mjs) into the commands it runs and
// the pinned rer it hands a checkout to. Only inside Wrangler's own CLI running a
// `wrangler d1 …` command, a Miniflare built with the same options as the one it has
// just disposed is that same instance: Wrangler still lists, splits and applies
// each migration in its own transaction and writes its ledger row exactly as it
// does without this file; only the workerd process is kept between executions,
// and disposed once nothing has asked for it for a moment. Miniflare's own exit
// hook stops it if the process ends first. Anything else is left as it was.
const Module = require('node:module');

const idleMs = 1000;
const wranglerCli = /[\\/]wrangler-dist[\\/]cli\.js$/;
const load = Module._load;
let wrapped;

Module._load = function (request, parent, isMain) {
 const exports = load.apply(this, arguments);
 if (request !== 'miniflare' || process.argv[2] !== 'd1' || !wranglerCli.test(parent?.filename ?? '') || typeof exports?.Miniflare !== 'function') return exports;
 wrapped ??= withReuse(exports);
 return wrapped;
};

function withReuse(miniflare) {
 const Original = miniflare.Miniflare;
 let kept;
 const release = entry => {
  if (kept === entry) kept = undefined;
  clearTimeout(entry.timer);
  return entry.dispose();
 };
 class Miniflare {
  constructor(options) {
   let key;
   try { key = JSON.stringify(options); } catch {}
   if (key !== undefined && kept?.key === key && kept.idle) {
    clearTimeout(kept.timer);
    kept.idle = false;
    return kept.instance;
   }
   const instance = new Original(options);
   const getD1Database = instance.getD1Database.bind(instance);
   instance.getD1Database = async (...args) => keepStatements(await getD1Database(...args));
   if (key === undefined) return instance;
   if (kept?.idle) void release(kept);
   const entry = { key, instance, idle: false, dispose: instance.dispose.bind(instance) };
   instance.dispose = () => {
    if (entry.idle) return Promise.resolve();
    entry.idle = true;
    entry.timer = setTimeout(() => { void release(entry); }, idleMs);
    return Promise.resolve();
   };
   kept = entry;
   return instance;
  }
 }
 return { ...miniflare, Miniflare };
}

// Miniflare's Node proxies release their remote objects on garbage collection.
// Wrangler passes freshly prepared statements directly to batch(). Keep those
// proxies reachable until workerd has consumed them, including on a slow batch.
function keepStatements(database) {
 return new Proxy(database, {
  get(target, name, receiver) {
   if (name !== 'batch') return Reflect.get(target, name, receiver);
   return async statements => {
    const retained = new Set(statements);
    try { return await target.batch(statements); }
    finally { retained.clear(); }
   };
  },
 });
}
