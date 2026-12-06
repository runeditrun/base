// The checkout's build can run rer through a pnpm symlink, or import its
// command store from a project script. Select by the module being imported,
// independent of the entry point that started this Node process.
import * as modules from 'node:module';

const hooks = new URL('./legacy-group-resolve.mjs', import.meta.url);
hooks.search = new URL(import.meta.url).search;
if (typeof modules.registerHooks === 'function') modules.registerHooks(await import(hooks.href));
else modules.register(hooks, import.meta.url);
