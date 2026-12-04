// A host assigns an exclusive block per tool within the company's loopback allocation.
// Fixed roles let setup, the detached supervisor and a later preview agree without discovery.
export function localPorts(env = process.env) {
 const value = env.RER_LOCAL_PORTS;
 if (value === undefined) return;
 const match = /^(\d{4,5})-(\d{4,5})$/.exec(value);
 const first = Number(match?.[1]), last = Number(match?.[2]);
 if (!match || first < 1024 || last > 65535 || last - first < 6 || last - first >= 1000) {
  throw Error('RER_LOCAL_PORTS must be an assigned low-high block of 7 to 1000 ports between 1024 and 65535.');
 }
 return { public: first, site: first + 1, runtime: first + 2, entry: first + 3,
  loopback: first + 4, debug: first + 5, registry: first + 6, helper: first + 7, last };
}

export function localMiniflareEnv(env = process.env) {
 const ports = localPorts(env);
 return ports ? {
  RER_MINIFLARE_ENTRY_PORT: String(ports.entry), RER_MINIFLARE_LOOPBACK_PORT: String(ports.loopback),
  RER_MINIFLARE_DEBUG_PORT: String(ports.debug), RER_MINIFLARE_REGISTRY_PORT: String(ports.registry),
 } : {};
}
