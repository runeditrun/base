import { readFile } from 'node:fs/promises';
import { join, sep } from 'node:path';

export function firstRunInput() {
 let file, foldedFile;
 return [{
  name: 'rer:private-first-run',
  apply: 'serve',
  configResolved(config) {
   file = join(config.root, 'src/first-run.json').split(sep).join('/');
   foldedFile = file.toLowerCase();
   if (!config.server.fs.strict || !config.fsDenyGlob(file)) {
    throw new Error('firstRunInput requires strict Vite file serving and **/src/first-run.json in server.fs.deny.');
   }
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
