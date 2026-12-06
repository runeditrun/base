import { readFile } from 'node:fs/promises';
import { join, sep } from 'node:path';

const pattern = '**/src/first-run.json';
// Vite's own server.fs.deny, which a configured list replaces.
const viteDeny = ['.env', '.env.*', '*.{crt,pem}', '**/.git/**'];

// The client may never load src/first-run.json (the company content setup writes); the Worker's own plain JSON import
// still does. `check` sees the resolved config and the file before any request.
function firstRunLoaders(check) {
 let file, foldedFile;
 return [{
  name: 'rer:private-first-run',
  apply: 'serve',
  configResolved(config) {
   file = join(config.root, 'src/first-run.json').split(sep).join('/');
   foldedFile = file.toLowerCase();
   check?.(config, file);
  },
  applyToEnvironment: environment => environment.config.consumer === 'client',
  // Vite can pre-transform client dependencies before their HTTP request.
  load: { order: 'pre', handler(id) {
   if (id.split(/[?#]/, 1)[0].toLowerCase() === foldedFile) {
    throw Object.assign(new Error('First-run input is server-only.'), { code: 'ERR_DENIED_ID', id });
   }
  } },
 }, {
  name: 'rer:worker-first-run',
  apply: 'serve',
  applyToEnvironment: environment => environment.config.consumer === 'server',
  // Give edition-specific loaders precedence. Only the plain JSON import
  // reads setup data. Vite still supplies its usual JSON transform and HMR.
  load: { order: 'post', handler(id) {
   if (id === file) return readFile(file, 'utf8');
  } },
 }];
}

export function firstRunInput() {
 return firstRunLoaders((config, file) => {
  if (!config.server.fs.strict || !config.fsDenyGlob(file)) {
   throw new Error('firstRunInput requires strict Vite file serving and **/src/first-run.json in server.fs.deny.');
  }
 });
}

// rer's own development server applies the same rule to every checkout it starts, whatever the seed's Vite config
// says: src/first-run.json joins server.fs.deny (beside Vite's defaults when the seed lists none).
export function firstRunDevelopment() {
 return [{
  name: 'rer:dev-first-run-deny',
  apply: 'serve',
  config(config) {
   const deny = config.server?.fs?.deny;
   if (deny?.includes(pattern)) return;
   return { server: { fs: { deny: [...(deny ? [] : viteDeny), pattern] } } };
  },
 }, ...firstRunLoaders()];
}
