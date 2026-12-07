// Supplies this launcher's fixes to an older pinned package, in every Node
// process of its launch. The checkout's build can run rer through a pnpm
// symlink, or import its command store from a project script, so select by the
// module being imported, independent of the entry point that started Node.
import * as modules from 'node:module';
import { fileURLToPath } from 'node:url';
import { renewalExpiry } from '../../cli/renewal-contract.mjs';

const hooks = new URL('./pinned-resolve.mjs', import.meta.url);
hooks.search = new URL(import.meta.url).search;
const deployEntrypoints = ['../rer.mjs', '../../bin/rer.mjs'].map(path => fileURLToPath(new URL(path, import.meta.url)));
const managedDeploy = process.connected && Number.isFinite(Date.parse(process.env[renewalExpiry])) &&
 process.env.RER_DEPLOY_TRUST === 'operator-trusted' && process.argv[2] === 'deploy' && deployEntrypoints.includes(process.argv[1]);
// NODE_OPTIONS also reaches the checkout's build tools. This fix belongs to
// the launcher and its managed deploy children that receive the IPC channel.
if (hooks.searchParams.get('fixes') !== 'deploy' || managedDeploy) {
 if (typeof modules.registerHooks === 'function') modules.registerHooks(await import(hooks.href));
 else modules.register(hooks, import.meta.url);
}
