import {fileURLToPath} from 'node:url';
import { privateDirectory } from './private-files.mjs';
import { localInstaller } from './adapter.mjs';
import { selectLocalState, LocalStateSafetyError } from './local/state.mjs';
import {operatorPrerequisites} from './operator-prerequisites.mjs';
import { localOperatorMailProvider, localOperatorSettings, prepareOperatorMail, settleOperatorMail } from './operator-settings.mjs';
import { migrateOperator } from './operator-migrations.mjs';
import { inspectLocalData, missingOwner, refuseLostData, refuseLostKey, sealedWithout } from './local-data.mjs';
import { installOperator } from './operator-install.mjs';
import { keepBranding } from './branding-file.mjs';
import { join, delimiter } from 'node:path';

export function operatorInstaller({ database, features, prepare, prepareData }) {
 const secrets = {
  keepExisting: true, originKey: 'AUTH_ORIGIN', afterWrite: settleOperatorMail,
  values: ({ origin }) => ({ AUTH_LOCAL: 'true', AUTH_ORIGIN: origin, MAIL_PROVIDER: localOperatorMailProvider, MAIL_FROM: 'auth@localhost.test' }),
 };
 const lifecycle=localInstaller({
  features, node: '22.20.0',
  failure: (error,{store})=>error instanceof LocalStateSafetyError ? store.redact(error.message) : undefined,
  async prepare(context) { await prepareOperatorMail(context); context.localState = await selectLocalState(context.root); await refuseLostData(context.root, database); await refuseLostKey(context, database, secrets); await privateDirectory(context.root, ['.wrangler', 'state']); await keepBranding(context.root, () => prepare?.(context)); },
  prepareData,
  guard: async ({ root }) => { await selectLocalState(root); },
  secrets,
  build: ['pnpm', ['run', '--silent', 'build:app']],
  migrate: context => migrateOperator(context, database),
  // Setup uses the local entry for owner-side dependency approval without mail.
  start: developmentTarget,
  owner: { existingOwnerViaSignIn: true, displayName: input => input.displayName || 'Owner' },
  signIn: { emailKey: 'OWNER_EMAIL', returnTo: '/setup' },
 });
  // A demo migrates and claims the owner in its own state, so it never opens the
 // checkout's database: even read-only, SQLite rewrites its -shm index.
 return {...lifecycle,localData:async(root,vars)=>({...await inspectLocalData(root,database),sealed:await sealedWithout(root,database,vars),missingOwner:await missingOwner(root,database)}),localPrerequisites:async({root,vars,demo})=>localOperatorSettings(vars) ?? (demo ? true : await operatorPrerequisites(root)),install:(root,input,store,onApp,signal)=>installOperator(root,input,store,onApp,signal,lifecycle.hooks)};
}

// Setup and dev give the real Vite listener one finite fifteen-minute startup
// budget, including its announcement and health check; no second readiness wait.
// Only local runtimes receive the dev key; vite.config.ts passes it to `vite dev` alone.
// No runtime rer starts serves the Local Explorer: it reads and writes the store
// without the key. trafficProxy also refuses /cdn-cgi/* on the public listener.
const devBindings = devKey => devKey ? { RER_DEV_KEY: devKey, RER_DEV_IDENTITY: 'on' } : {};
const developmentEnvironment = () => { const { RER_MODELS_SERVICE, RER_MODELS_KEY, RER_DEMO, RER_DEMO_EXPIRES, RER_STATE_DIR, RER_DEMO_RUN_URL, ...env } = process.env; return env; };
// A demo's Vite persists to its own folder (the seed's vite.config reads RER_STATE_DIR)
// and its Worker sees RER_DEMO=1 and the demo's end (modules/demo).
const demoBindings = demo => demo ? { RER_DEMO: '1', RER_DEMO_EXPIRES: demo.ends, RER_STATE_DIR: demo.state, RER_DEMO_RUN_URL: demo.runUrl } : {};
export const developmentTarget = ({ root, origin, devKey, modelsLive, demo }) => [process.execPath, [fileURLToPath(new URL('./development-runtime.mjs',import.meta.url)), 'dev', '--host', '127.0.0.1', '--port', '0', '--strictPort'], { timeoutMs: 900000, runtimePortHandshake: true, runtimeDrain: true, stdio: ['ignore','pipe','pipe','ipc'], env: { ...developmentEnvironment(), PATH: [process.env.PATH, join(root, 'node_modules', '.bin')].filter(value => value !== undefined).join(delimiter), RER_DEV_ORIGIN: origin, WRANGLER_SEND_METRICS: 'false', X_LOCAL_EXPLORER: 'false', ...devBindings(devKey), ...(modelsLive ? { RER_MODELS_SERVICE: modelsLive.baseUrl, RER_MODELS_KEY: modelsLive.apiKey } : {}), ...demoBindings(demo) } }];

export const previewTarget = ({ origin, devKey, scheduled }) => [process.execPath, [fileURLToPath(new URL('./production-runtime.mjs', import.meta.url))], { runtimePortHandshake: true, runtimeDrain: true, stdio: ['ignore','pipe','pipe','ipc'], env: { ...process.env, RER_DEV_ORIGIN: origin, RER_RUNTIME_HOST: '127.0.0.1', RER_RUNTIME_PORT: '0', WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_INCLUDE_PROCESS_ENV: 'false', X_LOCAL_EXPLORER: 'false', RER_RUNTIME_TRIGGERS: scheduled ? '1' : '0', ...(devKey ? { RER_DEV_KEY: devKey } : {}) } }];
