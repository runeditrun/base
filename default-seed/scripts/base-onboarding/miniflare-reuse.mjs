import { localMiniflareEnv } from './local-ports.mjs';
import { fileURLToPath } from 'node:url';

// The environment that preloads miniflare-reuse.cjs into every Node process
// started under it (see that file: it acts only inside Wrangler's own CLI on a
// `wrangler d1 …` command, and changes nothing else).
const preload = `--require ${JSON.stringify(fileURLToPath(new URL('./miniflare-reuse.cjs', import.meta.url)))}`;
export function miniflareReuseEnv(env = process.env) {
 if (env.RER_LOCAL_PORTS !== undefined) env = { ...env, ...localMiniflareEnv(env) };
 if (String(env.NODE_OPTIONS ?? '').includes(preload)) return env;
 return { ...env, NODE_OPTIONS: [env.NODE_OPTIONS, preload].filter(Boolean).join(' ') };
}
