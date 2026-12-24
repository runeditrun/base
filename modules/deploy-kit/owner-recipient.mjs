import { firstClaimMailbox, heldFirstClaim, strandedFirstClaim, unfinishedFirstClaim, unverifiedFirstClaim } from './first-owner-claim.mjs';
import { regularBytes } from './artifact.mjs';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveProject } from '../../cli/project.mjs';
import { localSettingKeys } from '../../cli/settings.mjs';
import { shared } from '../../cli/shared.mjs';
import { secretBinding } from './worker.mjs';
import { normalizeEmail } from '../operator-auth/policy.mjs';
import { readJson } from '../operator-auth/identity/oidc/network.mjs';
import { refuse } from '../../cli/errors.mjs';
import { claimedOwnerEmail, retainsSsoDatabase } from './owner-signin.mjs';
import { assertNoPendingPutBack, assertSettledReceipt, matchesPendingUpload, sameDeployment } from './owner.mjs';

// Standalone kit invocations use the seed bootstrap field when it is declared.
export async function directOwnerFields(root) {
 const descriptor = await lstat(join(root, 'OPERATIONS.json')).catch(error => {
  if (error.code !== 'ENOENT') throw error;
 });
 if (descriptor) {
  const project = await resolveProject(root);
  if (project.adapter) {
   if (project.adapter.setup) {
    const { loadInstallerSeed } = await shared('setup-manifest.mjs');
    project.setupSeed = await loadInstallerSeed(root, project.adapter);
   }
   return {email:localSettingKeys(project).email, token:project.adapter.hooks?.owner?.tokenKey ?? project.setupSeed?.manifest.steps?.find(step => step.type === 'owner-claim')?.tokenField};
  }
 }
 let bytes;
 try { bytes = await regularBytes(join(root, 'rer-setup.json'), 256 * 1024); }
 catch (error) { if (error.code === 'ENOENT') return {email:'OWNER_EMAIL'}; throw error; }
 const claim = JSON.parse(bytes).steps?.find(step => step.type === 'owner-claim');
 return {email:claim?.emailField ?? 'OWNER_EMAIL', token:claim?.tokenField};
}

export function bootstrapMailbox(declaration, env, field) {
 const binding = declaration.secrets?.find(row => row.binding === field);
 if (!binding) return declaration.vars?.[field];
 const publicDefault = binding.publicDefault ?? (declaration.publicSettings?.includes(field) ? declaration.vars?.[field] : undefined);
 return secretBinding({...binding, publicDefault}, env)?.text;
}

export function recipientProblem(field, email, destinations) {
 let mailbox;
 try { mailbox = normalizeEmail(email); } catch { /* Missing or unreadable mailbox. */ }
 if (!destinations.includes(mailbox)) return `the EMAIL binding's allowed_destination_addresses must include the resolved ${field} to deliver owner sign-in mail`;
}

export async function hostedSso(fetch, origin, issuer) {
 const status = await readJson(fetch, origin + '/auth/dependencies/status', {timeoutMs:5000});
 const link = status.links?.find(row => row.interface === 'oidc-provider@1' && row.issuer === issuer && row.linked === true);
 return {linked: Boolean(link), enabled: link?.signInEnabled === true};
}

// Only deploy preflight can inspect an interrupted upload. Sign-in and secret
// commands still require a settled receipt.
export function assertRecipientDeployment(state, live) {
 const {pendingUpload, pendingSecret, receipt} = state;
 if (pendingUpload && !pendingSecret) {
  if (matchesPendingUpload(pendingUpload, live)) return;
  // That upload never took effect: the recorded version still serves, as before it.
  if (receipt && live && !pendingUpload.provider && sameDeployment(live, receipt.provider)) return assertNoPendingPutBack(state);
  if (receipt && live) throw new Error('owned-resource-replaced');
 }
 assertSettledReceipt(state);
 if (!live || !sameDeployment(live, receipt.provider)) throw new Error('owned-resource-replaced');
}

export async function checkOwnerRecipient({api, state, live, plan, env, ownerEmailField, ssoIssuer, origin, fetch}) {
 const destinations = plan.send_email?.[0]?.allowed_destination_addresses;
 if (!destinations && !ssoIssuer) {
  // Unrestricted mail or mail turned off proves nothing about the owner. While no owner
  // holds the retained auth D1, a first-owner proof still decides, on its own mail settings.
  if (live && heldFirstClaim(state) && !await claimedOwnerEmail(api, state, live, plan.d1)) throw unfinishedFirstClaim();
  return;
 }
 let email, firstClaim = false;
 if (live || state.pendingUpload || state.receipt) {
  assertRecipientDeployment(state, live);
  if (ssoIssuer && await retainsSsoDatabase(api, state, live, plan.d1, ssoIssuer)
      && (await hostedSso(fetch, origin, ssoIssuer)).enabled) return;
  if (destinations && live) email = await claimedOwnerEmail(api, state, live, plan.d1);
  if (!email && destinations && live) {
   email = await firstClaimMailbox(api, state, live, plan.d1, ownerEmailField, bootstrapMailbox(plan,env,ownerEmailField));
   firstClaim = Boolean(email);
   if (!email && strandedFirstClaim(state)) throw unverifiedFirstClaim();
  }
 } else {
  email = bootstrapMailbox(plan, env, ownerEmailField);
 }
 if (ssoIssuer && !destinations) throw refuse('The selected SSO issuer is no longer enabled.');
 const issue = recipientProblem(ownerEmailField, email, destinations);
 if (issue) throw refuse(issue);
 return firstClaim;
}
