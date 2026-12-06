// Pins 0.2.159 through 0.2.207 start Vite for rer dev and setup without keeping src/first-run.json, the company
// content setup writes, from the browser: a seed whose Vite config allows src served it on loopback. Their dev
// runtime takes its file-scope plugin from here, with this launcher's first-run rule beside it.
import { firstRunDevelopment } from '../../onboarding/first-run-input.mjs';

const pinned = await import(`${new URL(import.meta.url).searchParams.get('pinned')}?pinned`);

export function developmentFileScope(root) {
 return [pinned.developmentFileScope(root), ...firstRunDevelopment()];
}
