// The public proxy has already closed its sockets when dev stops. A quiet
// event stream can outlive that disconnect inside workerd. Let the existing
// subscription tick close it in its own request context, before the next read.
const location = new URL(import.meta.url).searchParams.get('pinned');
const pinned = await import(location);
const sockets = await import(new URL('./workerd-websockets.mjs', location));
const children = new Set();
const stopEvent = 'rer:stop-subscriptions';

// Only the storage children identified by the pin's existing drain.
export function workerdWebSockets(child) {
 children.add(child);
 child.once('exit', () => children.delete(child));
 return sockets.workerdWebSockets(child);
}

// Miniflare destroys both log pipes before asking workerd to stop. workerd
// can still report a disconnected peer while finishing its response. Keep
// reading until EOF so writing the diagnostic cannot itself kill workerd.
function drainOutput(child, stream) {
 const destroy = stream.destroy;
 stream.destroy = function (error) {
  if (error || this.readableEnded) return destroy.call(this, error);
  return this;
 };
 child.once('exit', () => { stream.destroy = destroy; });
}

export function developmentWorkerReload(key) {
 const reload = pinned.developmentWorkerReload(key);
 const workers = new Map();
 const subscriptions = {
  name: 'rer:dev-subscriptions',
  enforce: 'pre',
  applyToEnvironment: environment => environment.config.consumer === 'server',
  transform(code, id) {
   const tick = 'const tick = async () => {';
   if (!id.endsWith('/modules/agent-door/subscriptions.ts') ||
       !code.includes('notifications/subscriptions/acknowledged') ||
       !code.includes('subscriptionLifetimeMs') || !code.includes(tick)) return;
   workers.set(this.environment.name, this.environment);
   return code.replace(tick, tick + '\n        if (import.meta.hot?.data.rerStopping) return close()') + `
if (import.meta.hot) import.meta.hot.on('${stopEvent}', () => { import.meta.hot.data.rerStopping = true })
`;
  },
 };
 return {
  plugin: [reload.plugin, subscriptions],
  async stop() {
   await reload.stop();
   if (!workers.size) return;
   for (const child of children) {
    drainOutput(child, child.stdout);
    drainOutput(child, child.stderr);
   }
   for (const worker of workers.values()) worker.hot.send(stopEvent);
  },
 };
}
