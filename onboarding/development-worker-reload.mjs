const workerEntry = '\0virtual:cloudflare/worker-entry';
const restart = 'virtual:rer/restart-worker';

// The Cloudflare runner accepts updates inside its Durable Object. Its
// hot.send calls that same object by RPC, retaining a service reference
// through workerd shutdown. Use the runner's ordinary module load channel
// for restarts instead. A dynamic import would itself go through the DO.
export function developmentWorkerReload(ssrImportKey) {
 let server, restarting, changed = false, closing = false;
 let active = 0, drained;
 async function restartServer() {
  if (active) {
   await new Promise(resolve => { drained = resolve; });
   drained = undefined;
   if (closing) return;
  }
  do {
   changed = false;
   server.config.logger.info('Worker exports have changed. Restarting dev server.');
   await server.restart();
  } while (changed && !closing);
 }
 const plugin = {
  name: 'rer:worker-reload',
  configureServer: { order: 'pre', handler(value) {
   server ??= value;
   // Cloudflare replaces workerd before Vite closes the old listener.
   // Let admitted requests finish before replacing their runner. Refuse
   // new requests during the swap, without ever replaying a write.
   value.middlewares.use((req, res, next) => {
    if (!restarting) {
     active++;
     res.once('close', () => { if (--active === 0) drained?.(); });
     return next();
    }
    res.writeHead(503, { 'Retry-After': '1', 'Cache-Control': 'no-store' });
    res.end('Worker restarting.');
   });
  } },
  // While Vite swaps the runners, a save can reach the new module graph
  // after workerd chose its wrappers but before HMR is listening. Vite
  // merges concurrent restarts, so replay once after the swap finishes.
  hotUpdate({ modules }) {
   if (restarting && modules.length && this.environment.moduleGraph.getModuleById(workerEntry)) changed = true;
  },
  applyToEnvironment: environment => environment.config.consumer === 'server',
  resolveId(id) { if (id === restart) return '\0' + id; },
  load(id) {
   // Stop must not wait for a fresh Worker graph to compile. Vite keeps
   // the original server on a cancelled restart, so it can still be closed.
   if (closing && restarting) throw new Error('Worker restart cancelled by rer dev --stop.');
   if (id !== '\0' + restart) return;
   if (restarting) changed = true;
   else if (!closing) {
    restarting = restartServer().finally(() => { restarting = undefined; });
    // Report background failures without converting the promise stop awaits
    // into a successful restart.
    void restarting.catch(error => server.config.logger.error('Worker reload failed. Restart rer dev. ' + error));
   }
   return 'export {}';
  },
  transform(code, id) {
   if (id !== workerEntry) return;
   // Keep Cloudflare's entry, polyfills, accept callback and classification.
   // Compare the old entry to the replacement, including removed exports.
   return code + `
import * as previousEntry from 'virtual:cloudflare/user-entry'
import { getExportTypes as classify } from 'virtual:cloudflare/export-types'
if (import.meta.hot) {
 const send = import.meta.hot.send.bind(import.meta.hot)
 const previous = classify(previousEntry)
 import.meta.hot.send = (event, next) => {
  if (event !== 'vite-plugin-cloudflare:worker-export-types') return send(event, next)
  const names = Object.keys(next)
  if (names.length !== Object.keys(previous).length ||
      names.some(name => !Object.hasOwn(previous, name) || previous[name] !== next[name])) {
   ${ssrImportKey}('/@id/${restart}').catch(error => {
    console.error('Worker reload failed. Restart rer dev.', error)
   })
  }
 }
}
`;
  },
 };
 // Let the caller close the replacement if stop arrived during restart.
 return { plugin, async stop() { closing = true; drained?.(); await restarting; } };
}
