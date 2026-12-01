import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const setting = (env, name) => env['npm_config_' + name] ?? env['NPM_CONFIG_' + name.toUpperCase()];

async function registryIn(file, env) {
 let text;
 try { text = await readFile(file, 'utf8'); }
 catch (error) { if (error.code === 'ENOENT') return; throw error; }
 let registry;
 for (const line of text.split(/\r?\n/)) {
  const match = /^\s*registry\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#;]*))\s*(?:[;#].*)?$/.exec(line);
  if (match) registry = (match[1] ?? match[2] ?? match[3]).trim();
 }
 return registry?.replace(/\$\{([^}]+)\}/g, (expression, name) => env[name] ?? expression);
}

/** Read npm's unscoped registry, the only npm configuration needed to get pnpm. */
export async function npmRegistry(root, env = process.env) {
 const prefix = setting(env, 'prefix') ?? dirname(dirname(process.execPath));
 const configured = setting(env, 'registry')
  ?? await registryIn(join(root, '.npmrc'), env)
  ?? await registryIn(setting(env, 'userconfig') ?? join(env.HOME || homedir(), '.npmrc'), env)
  ?? await registryIn(setting(env, 'globalconfig') ?? join(prefix, 'etc', 'npmrc'), env)
  ?? 'https://registry.npmjs.org';
 const url = URL.parse(configured);
 if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
  throw Error('Set the npm registry to an HTTP or HTTPS URL without embedded credentials, a query or a fragment.');
 }
 if (!url.pathname.endsWith('/')) url.pathname += '/';
 return url;
}
