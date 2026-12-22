// A seed's own deploy hook can keep a private copy of the settings it first deployed and refuse a run that gives others
// (Penny's installer does). `rer deploy --set-secret` changes the Worker's mail without that hook, so the copy stays behind
// and refuses the owner's current settings on every later deploy. The Worker decides here, not the copy:
// - It holds every mail setting given: a deploy keeps them, so the copy takes the given values and one line says so.
// - It holds only some: a deploy would leave its mail in pieces, which is what the refusal protects. rer refuses with the
//   one secret change that sets them whole; the deploy after it goes through.
// Owner, timezone and every other saved setting stay as saved.
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cloudflareCredentials } from './deploy-needs.mjs';
import { hookState } from './deploy-hook-record.mjs';
import { deployAgain } from './deploy-inputs.mjs';
import { heldMailChange } from './deploy-mail-change.mjs';
import { workersScopeMessage } from './deploy-secret-error.mjs';
import { refuse } from './errors.mjs';
import { contained } from './project.mjs';
import { shared } from './shared.mjs';
import { cloudflare } from '../modules/deploy-kit/provider.mjs';

const MAIL = ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY', 'SENDGRID_EVENT_PUBLIC_KEY', 'RESEND_WEBHOOK_SECRET'];
const off = value => ['none', 'later'].includes(value?.trim());
const listed = names => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];

/** Before a seed's own hook deploys an environment again. `readEnv` gives the settings this run supplies. */
export async function followHookMail({ root, options, readEnv, report }) {
 const environment = options.environment ?? 'production';
 const path = environment === 'production' ? '.rer/deploy/production-secrets.json' : `.rer/deploy/environments/${environment}/secrets.json`;
 const file = join(root, path), saved = await savedCopy(root, path);
 if (!saved) return;
 const env = await readEnv(), given = name => typeof env[name] === 'string' && Boolean(env[name].trim());
 const same = name => name.endsWith('_EMAIL') ? env[name].trim().toLowerCase() === saved[name].trim().toLowerCase() : env[name] === saved[name];
 const differ = Object.keys(saved).filter(name => given(name) && !same(name));
 const other = differ.filter(name => !name.startsWith('MAIL_') && !MAIL.includes(name));
 if (other.length) report(`${listed(other)} in the environment or --env-file ${other.length > 1 ? 'differ' : 'differs'} from what this tool saved at an earlier deploy (${path}), and its deploy can refuse that. To keep the saved ${other.length > 1 ? 'values' : 'value'}, leave ${other.length > 1 ? 'them' : 'it'} out.`);
 // A hook switches mail on or off, or to a domain grant, by its own rules.
 const changed = differ.filter(name => MAIL.includes(name));
 if (!changed.length || off(env.MAIL_PROVIDER) || off(saved.MAIL_PROVIDER) || saved.MAIL_SEND_EMAIL !== undefined) return;
 if (cloudflareCredentials.some(name => !given(name))) return;
 const worker = await recordedWorker(root, environment);
 if (!worker) return;
 const live = await heldSecrets(env, worker);
 const names = MAIL.filter(name => name === 'MAIL_PROVIDER' || Object.hasOwn(saved, name));
 const kept = heldMailChange({ secrets: names.map(binding => ({ binding, environment: binding })) }, env, live, deployAgain(options), MAIL);
 const next = { ...saved, ...Object.fromEntries(changed.map(name => [name, env[name]])) };
 // Another provider: what only the earlier one used goes with it.
 if (changed.includes('MAIL_PROVIDER')) for (const name of MAIL) if (!given(name)) delete next[name];
 const { writePrivateFile } = await shared('private-files.mjs');
 await writePrivateFile(file, JSON.stringify(next, null, 2) + '\n');
 if (kept) report(kept);
}

// Anything but the owned private file of plain settings is the hook's to refuse, in its own words.
async function savedCopy(root, path) {
 await contained(root, path, { optional: true });
 let text;
 try {
  const stat = await lstat(join(root, path));
  if (!stat.isFile() || (stat.mode & 0o777) !== 0o600) return;
  text = await readFile(join(root, path), 'utf8');
 } catch (error) { if (error.code === 'ENOENT') return; throw error; }
 let saved;
 try { saved = JSON.parse(text); } catch { return; }
 if (saved && typeof saved === 'object' && Object.values(saved).every(value => typeof value === 'string')) return saved;
}

async function recordedWorker(root, environment) {
 const state = await hookState(root, environment) ?? join('.rer', 'deploy', `${environment}.json`);
 try {
  const record = JSON.parse(await readFile(join(root, state), 'utf8'));
  return record?.kind === 'rer-deploy-owner-state' && record.environment === environment && typeof record.worker === 'string' ? record.worker : undefined;
 } catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return; throw error; }
}

async function heldSecrets(env, worker) {
 try { return (await cloudflare({ accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN }).request(`/workers/scripts/${worker}/secrets`)).map(row => row.name); }
 catch (error) {
  if (error.status === 404) return [];
  const reason = workersScopeMessage(error) ?? (/^[a-z][a-z0-9-]{0,80}$/.test(error.message) ? error.message : 'no reason given');
  throw refuse(`The mail settings you gave differ from what this tool saved, and rer could not read which ones its Worker holds: ${reason}. Restore that access and deploy again. Nothing was built or uploaded.`);
 }
}
