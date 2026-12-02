import { rerInvocation } from './shared.mjs';
import { deploymentRecord } from './deployment-record.mjs';
import { contained } from './project.mjs';
import { refuse } from './errors.mjs';
import { regularBytes } from '../modules/deploy-kit/artifact.mjs';
import { join } from 'node:path';

// The deployment this checkout made of `environment`: where it answers (the public
// origin the deploy configured, declaration originVar, else the origin rer recorded)
// and the receipt rer wrote for it. `verb` names the command for its refusals.
export async function deployedTarget(root, options, declaration, environment, verb) {
 const state = await deploymentRecord(root, { ...options, verb: verb === 'signin --mail' ? 'signin' : verb });
 const path = await contained(root, state ?? join('.rer', 'deploy', `${environment}.json`));
 let record;
 try { record = JSON.parse(await regularBytes(path, 4 * 1024 * 1024)); } catch { record = undefined; }
 const deploy = `${rerInvocation()} deploy${environment === 'production' ? '' : ` --environment ${environment}`}`;
 if (record?.kind !== 'rer-deploy-owner-state' || record.environment !== environment || (declaration.project !== undefined && record.project !== declaration.project)) throw refuse(`The ${environment} deployment record in this checkout is not one rer can read. Run ${rerInvocation()} ${verb} from the checkout that deployed it.`);
 if (!record.receipt) throw refuse(`This checkout has no completed rer deployment of the ${environment} environment. Run ${deploy} first.`);
 const configured = typeof declaration.originVar === 'string' ? record.receipt.config?.vars?.[declaration.originVar] : undefined;
 for (const candidate of [configured, record.receipt.origin]) {
  const origin = httpsOrigin(candidate);
  if (origin) return { origin, receipt: record.receipt };
 }
 throw refuse(`The ${environment} deployment record names no HTTPS address for the tool. Run ${deploy} again to record it.`);
}

function httpsOrigin(value) {
 if (typeof value !== 'string') return undefined;
 try {
  const url = new URL(value);
  // A deployment answers on HTTPS; a loopback address is a local stand-in for one.
  const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return (url.protocol === 'https:' || loopback) && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash ? url.origin : undefined;
 } catch { return undefined; }
}
