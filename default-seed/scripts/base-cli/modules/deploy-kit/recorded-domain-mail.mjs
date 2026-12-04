import { join, resolve } from 'node:path';
import { ownerStateTarget, readOwnerState } from './owner.mjs';

// Reconstruct the last explicit domain answer for a credentials-only retry.
// The receipt supplies plan inputs, never consent. The uploader compares the
// resulting plan to current Worker settings again under the deployment lock.
export async function recordedDomainMail(root, environment, state, declaration, env) {
 if (declaration.secrets !== undefined && !Array.isArray(declaration.secrets)) return declaration;
 if (declaration.send_email !== undefined || !env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_API_TOKEN) return declaration;
 const mailInput = name => /^(?:MAIL_|SENDGRID_API_KEY$|RESEND_API_KEY$|TEXT_RELAY_URL$)/.test(name);
 if (Object.keys(env).some(name => mailInput(name) && env[name]?.trim()) ||
     declaration.secrets?.some(item => mailInput(item?.binding) && env[item.environment]?.trim())) return declaration;
 const statePath = resolve(root, state ?? join('.rer', 'deploy', environment + '.json'));
 const target = await ownerStateTarget({ accountId: env.CLOUDFLARE_ACCOUNT_ID }, { project: declaration.project, environment, statePath });
 const { receipt } = await readOwnerState(statePath, target);
 const config = receipt?.config;
 if (!config?.send_email) return declaration;
 return { ...declaration, send_email: config.send_email, vars: { ...declaration.vars, MAIL_PROVIDER: config.vars.MAIL_PROVIDER, MAIL_FROM: config.vars.MAIL_FROM } };
}
