import { refuse } from './errors.mjs';
import { rerInvocation, shared } from './shared.mjs';

// The launcher sets this on the setup it runs with a port it chose itself, so
// that port does not count as one the person gave.
export const launcherChosePort = 'RER_LAUNCH_CHOSE_PORT';

// Whether the person gave this start its port: `--port N`, or a range start in
// RER_DEV_PORT_FROM. A front-door start has no port of its own.
export function portGiven(selected, env = process.env) {
 if (!selected || selected.door || !selected.port) return false;
 return Boolean((selected.explicitPort && env[launcherChosePort] !== '1') || env.RER_DEV_PORT_FROM || env.RER_LOCAL_PORTS !== undefined);
}

// context.helperPort for a seed's start hook: a port for a helper the start
// runs beside its app (a practice target, a fixture server), next in the range
// the person gave rer: the first free port above the app's, skipping busy ports
// and those already handed out this start. Without a given port it is
// undefined, and the seed keeps its own default.
export function helperPorts(selected, env = process.env) {
 if (!portGiven(selected, env)) return undefined;
 const handed = new Set([selected.port]);
 return async () => {
  const { localPorts } = await shared('local-ports.mjs');
  const assigned = localPorts(env);
  if (assigned) {
   const port = assigned.helper + handed.size - 1;
   if (port > assigned.last) throw refuse('The tool has used every helper port in its RER_LOCAL_PORTS block.');
   handed.add(port);
   return port;
  }
  const { searchPort } = await shared('port-probe.mjs');
  const found = await searchPort({ host: '127.0.0.1', from: selected.port + 1, hosts: ['127.0.0.1', '::1'], skip: port => handed.has(port), verb: 'dev' });
  if (found.port === undefined) throw refuse(`No free port for a local helper from ${found.range[0]} to ${found.range[1]}: all ${found.tried} ports tried were in use. Stop something that holds one, or run ${rerInvocation()} dev --port PORT with free ports above it.`);
  handed.add(found.port);
  return found.port;
 };
}
