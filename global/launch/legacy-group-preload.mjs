// The pin may re-exec on its own Node. Load the hook in its CLI processes,
// leaving pnpm, Vite and the application's other Node programs alone.
import { register } from 'node:module';
import { sep } from 'node:path';

const directory = new URL(import.meta.url).searchParams.get('package');
if (directory && process.argv[1]?.startsWith(directory + sep)) {
 register('./legacy-group-resolve.mjs', import.meta.url, { data: directory });
}
