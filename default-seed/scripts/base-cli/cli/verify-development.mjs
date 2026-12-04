import { createRequire, isBuiltin } from 'node:module';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dependencies } from '../edition-authoring/module-edges.mjs';
import { withoutLocalSettings } from './local-env.mjs';
import { firstRunPath } from './company-files.mjs';
import { shared } from './shared.mjs';

const sourceFile = /\.[cm]?[jt]sx?$/;
const localImport = /^(?:\.{1,2}\/|\/|file:)/;
const pathname = id => id.split(/[?#]/, 1)[0];
const inputNames = input => typeof input === 'string' ? [input] : Array.isArray(input) ? input : Object.values(input ?? {});

export async function verifyDevelopment({ root, adapter }, store, signal, operationToken) {
 const label = 'Checking the Vite development import graph';
 const start = performance.now();
 const dotenv = ['.env', '.env.local', '.env.development', '.env.development.local'];
 await withoutLocalSettings(root, { settings: [...(adapter.settings ?? []), ...dotenv], operationToken }, () =>
  store.run(label, process.execPath, [fileURLToPath(import.meta.url), adapter.devIdentity?.entry ?? ''], {
   cwd: root, signal, heavy: false, env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
    CLOUDFLARE_VITE_FORCE_LOCAL: 'true', WRANGLER_SEND_METRICS: 'false',
   },
  }));
 store.report(`Development import check passed in ${((performance.now() - start) / 1000).toFixed(2)} s.`);
}

async function checkDevelopment(root, declaredEntry) {
 const require = createRequire(join(root, 'package.json'));
 const vite = await import(pathToFileURL(require.resolve('vite')).href);
 const { developmentFileScope } = await shared('development-file-scope.mjs');
 const config = await vite.resolveConfig({ root, plugins: [developmentFileScope(root)], envDir: false }, 'serve');
 const resolveId = vite.createIdResolver(config);
 const failures = new Set(), checked = new Map();
 const scan = file => {
  if (!checked.has(file)) checked.set(file, readFile(file, 'utf8').then(text => dependencies(text, file).filter(edge => !edge.types && edge.kind === 'import')));
  return checked.get(file);
 };
 const display = file => vite.normalizePath(relative(root, file));
 const inProject = file => {
  const path = relative(config.root, file);
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
 };
 for (const [name, options] of Object.entries(config.environments)) {
  const environment = new vite.DevEnvironment(name, config, { hot: false });
  const devEntry = options.consumer === 'server' && declaredEntry ? resolve(root, declaredEntry) : undefined;
  const entries = new Set([...inputNames(options.input), ...inputNames(options.optimizeDeps.entries), ...inputNames(options.build.rollupOptions.input),
   ...(devEntry ? [devEntry] : [])]);
  const pending = [], visited = new Set(), analyzed = new Map();
  let initialized;
  const visit = async (id, importer) => {
   const file = pathname(id);
   if (!isAbsolute(file) || file.split(sep).includes('node_modules')) return;
   const normalized = vite.normalizePath(file);
   // Vite marks resolved /@fs/ imports safe, while root-relative URLs are
   // subject to the checkout's own Vite import-analysis rules.
   const denied = config.server.fs.strict && config.fsDenyGlob(normalized);
   if (importer && denied && options.consumer === 'server' && display(id) === firstRunPath) {
    // The file server refuses this path. Verify that the Worker's own Vite
    // environment can still load its JSON through the seed's server plugin.
    initialized ??= environment.init();
    await initialized;
    await environment.transformRequest('/' + firstRunPath);
    return;
   }
   if (importer && denied) {
    failures.add(`${display(file)} matches Vite server.fs.deny (imported by ${display(importer)}).`);
    return;
   }
   if (importer && inProject(file) && !vite.isFileLoadingAllowed(config, normalized)) {
    // A Vite version may authorize a resolved path while transforming its
    // importer. Use that transform without starting a server or module runner.
    if (!analyzed.has(importer)) {
     const url = inProject(importer) ? `/${vite.normalizePath(relative(config.root, importer))}` : `/@fs${vite.normalizePath(importer)}`;
     initialized ??= environment.init();
     analyzed.set(importer, initialized.then(() => environment.transformRequest(url)));
    }
    await analyzed.get(importer);
    if (!vite.isFileLoadingAllowed(config, normalized)) {
     failures.add(`${display(file)} is outside of Vite serving allow list (imported by ${display(importer)}).`);
     return;
    }
   }
   if (!visited.has(file) && sourceFile.test(file)) { visited.add(file); pending.push(file); }
  };
  try {
   for (const entry of entries) {
    if (!sourceFile.test(entry) || /[*?[\]{}]/.test(entry)) continue;
    const file = await resolveId(environment, resolve(config.root, entry));
    if (file) await visit(file);
    else if (entry === devEntry) failures.add(`Vite could not resolve the declared development entry ${display(devEntry)}.`);
   }
   while (pending.length) {
    const batch = pending.splice(0, 32);
    await Promise.all(batch.map(async importer => {
     for (const { literal } of await scan(importer)) {
      if (isBuiltin(literal) || literal.startsWith('cloudflare:')) continue;
      const id = await resolveId(environment, literal.startsWith('file:') ? fileURLToPath(literal) : literal, importer);
      if (id) await visit(id, importer);
      else if (localImport.test(literal)) failures.add(`Vite could not resolve ${JSON.stringify(literal)} imported by ${display(importer)}.`);
     }
    }));
   }
  } finally {
   if (initialized) await environment.close();
  }
 }
 return [...failures].sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
 try {
  const failures = await checkDevelopment(process.cwd(), process.argv[2]);
  if (failures.length) {
   for (const failure of failures) process.stderr.write(`${failure}\n`);
   process.exitCode = 1;
  }
 } catch (error) {
  process.stderr.write(`Could not check the Vite development import graph. ${error.message}\n`);
  process.exitCode = 1;
 }
}
