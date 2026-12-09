// Runs only inside the networkless build container. Everything it returns is
// project input to the operator's controller, including this driver's output.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire, registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { packageBuild } from '../modules/deploy-kit/prepare.mjs';
import { localPath } from '../modules/deploy-kit/validation.mjs';
import { preparedProduct } from './isolated-hook-owner.mjs';

const root = process.cwd();
let stage = 47;
try {
 const inputs = JSON.parse(await readFile('/work/inputs.json', 'utf8'));
 for (const [path, bytes] of Object.entries(inputs.publicFiles ?? {})) {
  if (!['src/first-run.json', 'src/branding.json'].includes(path) || typeof bytes !== 'string') throw Error('unsupported public build input');
  await writeFile(join(root, path), bytes);
 }
 if (inputs.mailProvider !== undefined) process.env.MAIL_PROVIDER = inputs.mailProvider;

 // A wrapper around the published factory still runs its own preparation. Its
 // one call to the factory builds a product for the operator to consume.
 registerHooks({
  resolve(specifier, context, nextResolve) {
   if (specifier === '@runeditrun/rer/deploy') return { url: new URL('./isolated-hook-owner.mjs', import.meta.url).href, shortCircuit: true };
   return nextResolve(specifier, context);
  },
 });
 stage = 43;
 const descriptor = JSON.parse(await readFile(join(root, 'OPERATIONS.json'), 'utf8'));
 const adapterFile = localPath(descriptor.seedContract?.adapter);
 const { commandAdapter: adapter } = await import(pathToFileURL(resolve(root, adapterFile)));
 stage = 44;
 if (typeof adapter?.deploy !== 'function' || adapter.deployPolicy !== undefined) throw Error('This hook requires a separate public preparation step for isolated deploy.');
 // Base's default owner hook names its owner with a function (displayName). The operator's controller never calls it:
 // it bootstraps the owner from target.json and verifyProduct holds the built route to it. Every other function, and
 // any route that is not a literal, is still refused.
 const owner = adapter.hooks?.owner;
 if (!owner || typeof owner !== 'object' || Array.isArray(owner)
  || Object.entries(owner).some(([key, value]) => typeof value === 'function' && key !== 'displayName')
  || ['path', 'returnTo'].some(key => owner[key] !== undefined && typeof owner[key] !== 'string')) {
  throw Error('Isolated deploy requires a declarative owner bootstrap.');
 }
 const requireProject = createRequire(join(root, 'package.json'));
 const { createCommands } = await import(pathToFileURL(requireProject.resolve('@runeditrun/rer/commands')));
 const state = { logs: [] };
 const store = await createCommands(await mkdtemp('/tmp/rer-build-'), state, { terminal: text => process.stderr.write(text) });
 Object.assign(store, {
  state,
  step: async label => { state.step = label; store.report(label); },
  phase: async phase => { state.phase = phase; },
 });
 if (adapter.setup?.manifestFile) store.setupManifest = JSON.parse(await readFile(join(root, localPath(adapter.setup.manifestFile)), 'utf8'));
 const options = { verb: 'deploy', environment: inputs.environment, dryRun: Boolean(inputs.dryRun), nonInteractive: true };
 const context = { root, adapter, options, store, signal: new AbortController().signal, setupManifest: store.setupManifest,
  declarationPath: adapter.deployDeclaration ?? adapter.deploy.declaration ?? 'deploy.json' };
 let product;
 try {
  product = preparedProduct(await adapter.deploy(context));
 } finally {
  await store.closeCommands();
 }
 stage = 46;
 const artifact = await packageBuild({ root, source: {sha:process.env.RER_BUILD_SOURCE_SHA,tree:process.env.RER_BUILD_SOURCE_TREE},
  runIdentity: { id: '0', attempt: '1' }, productDirectory: product.declaration.productDirectory ?? '', declaration: product.declaration });
 stage = 48;
 process.stdout.write(JSON.stringify({ artifact, declaration: product.declaration, mailProvider: product.mailProvider,
  owner: { path: owner.path ?? '/auth/bootstrap', returnTo: owner.returnTo ?? '/' } }));
} catch (error) {
 process.exit(error?.isolatedBuildFailed ? 45 : stage);
}
