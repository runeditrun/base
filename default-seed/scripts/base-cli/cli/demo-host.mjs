import { readFile } from 'node:fs/promises';
import { declarationFor } from './deploy-declaration.mjs';
import { contained } from './project.mjs';
import { invalid, missing, RerError } from './errors.mjs';
import { demoPlan } from '../modules/demo-host/plan.mjs';
import { demoRunDeclaration } from '../modules/demo/declaration.mjs';

export async function demoHostCommand(project, options, store, signal, out, operation) {
 const read = async path => { try { return JSON.parse(await readFile(await contained(project.root, path), 'utf8')); } catch (error) { if (error instanceof RerError) throw error; throw invalid(`Missing or malformed ${path}.`); } };
 const { value: app } = await declarationFor(project.root, project.adapter, options);
 const declaration = await read('deploy-demo.json');
 // Old releases wrote sizing and mode selectors. Consume their removal here
 // so pinning this release needs no per-seed declaration edit.
 const { instanceType: retiredSize, mode: retiredMode, ...nativeInput } = declaration;
 const nativeDeclaration = await demoRunDeclaration(nativeInput, { root: project.root, adapter: project.adapter, read });
 if (retiredSize !== undefined || retiredMode !== undefined) store.report('Hosted demos now use the native Loader host; remove the retired instanceType and mode keys from deploy-demo.json.');
 let plan;
 try { plan = demoPlan({ project: app.project, environment: options.environment ?? 'production', compatibilityDate: app.compatibilityDate, originVar: app.originVar, hostVariables: app.container?.hostVariables, declaration: nativeDeclaration, turnstileSiteKey: process.env.TURNSTILE_SITE_KEY?.trim() }); }
 catch (error) { throw invalid(`The demo deploy declaration is invalid (${error.message}). deploy-demo.json holds version, domain, name, and optionally maxInstances, ownerEmail, runUrl and plain settings.`); }
 if (options.remove) return removeDemo(plan, options, store, signal);
 if (process.env.RER_DEMO_OPERATOR_TOKEN && (process.env.RER_DEMO_OPERATOR_TOKEN.length < 32 || process.env.RER_DEMO_OPERATOR_TOKEN.length > 512)) throw invalid('RER_DEMO_OPERATOR_TOKEN must contain 32 to 512 characters.');
 const supplied = process.env.RER_DEMO_MEASUREMENT_TOKEN?.trim();
 if (supplied && (supplied.length < 32 || supplied.length > 512 || /[\s;,]/.test(supplied))) throw invalid('RER_DEMO_MEASUREMENT_TOKEN must contain 32 to 512 characters, with no spaces, semicolons or commas.');
 // The Vite build is a child of this operation; pass the already resolved exit.
 const previousRunUrl = process.env.RER_DEMO_RUN_URL;
 process.env.RER_DEMO_RUN_URL = plan.wrangler.vars.DEMO_RUN_URL;
 try { return await (await import('./demo-native.mjs')).nativeDemoCommand(project, options, store, signal, out, operation, app, plan); }
 finally { if (previousRunUrl === undefined) delete process.env.RER_DEMO_RUN_URL; else process.env.RER_DEMO_RUN_URL = previousRunUrl; }
}

async function removeDemo(plan, options, store, signal) {
 const names = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'];
 const demo = { worker: plan.worker, hostname: plan.hostname, hostnames: plan.hostnames };
 const absent = names.some(name => !process.env[name]?.trim());
 const planned = (resources, providerChecked) => {
  store.report(`--demo --remove would delete ${resources.join(', ') || `nothing: no demo Worker ${plan.worker} exists`}. This is a dry run: nothing was deleted.`);
  store.report(providerChecked ? 'Read from Cloudflare. A demo holds invented data, so no copy of it is made.'
   : `Read from deploy-demo.json only: Cloudflare was not asked, because ${names.join(' and ')} are not both set. Set them to see what exists.`);
  return { dryRun: true, removed: false, providerChecked, demo, wouldDelete: resources };
 };
 if (options.dryRun && absent) return planned([...plan.hostnames.map(name => `domain:${name}`), `worker:${plan.worker}`], false);
 if (absent) throw missing(`${names.join(' and ')} are required to remove the demo; see DEMO.md "Removing a hosted demo".`);
 const { cloudflare } = await import('../modules/deploy-kit/provider.mjs');
 const { providerRefusal } = await import('../modules/deploy-kit/diagnostics.mjs');
 const { demoInventory, demoRemove } = await import('../modules/demo-host/remove.mjs');
 const { demoRemovalFetch } = await import('./demo-removal-provider.mjs');
 await store.step(`${options.dryRun ? 'Reading' : 'Removing'} the demo Worker ${plan.worker} on ${plan.hostnames.join(', ')}`);
 let result;
 try {
  const api = cloudflare({ accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN, fetch: demoRemovalFetch(signal) });
  if (options.dryRun) {
   const found = await demoInventory(api, plan);
   return planned([...found.domains.map(row => `domain:${row.hostname}`), ...found.apps.map(() => `container:${plan.container}`),
    ...(found.bucket ? [`r2:${found.bucket.name}`] : []), ...(found.worker ? [`worker:${plan.worker}`] : [])], true);
  }
  result = await demoRemove({ api, plan });
 }
 catch (error) {
  if (error instanceof RerError) throw error;
  const code = /^[a-z0-9-]{1,80}$/.test(error.message) ? error.message : 'demo-remove-failed';
  const detail = [error.resource && `(${error.resource})`, error.remaining?.length && `still listed: ${error.remaining.join(', ')}`, providerRefusal(error)].filter(Boolean).join('; ');
  throw new RerError('deploy_refused', `Demo remove stopped: ${code}${detail ? ` ${detail}` : ''}. Nothing that is not the demo's was touched; run it again once the cause is fixed.`, 1);
 }
 store.report(result.alreadyRemoved ? `deploy --demo --remove: no demo Worker ${plan.worker} exists; nothing to remove.` : `Removed ${result.removed.join(', ')} and read back that each is gone.`);
 return { removed: true, demo, deleted: result.removed, alreadyRemoved: Boolean(result.alreadyRemoved) };
}
