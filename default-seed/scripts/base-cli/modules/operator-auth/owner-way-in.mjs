// Whether the owner can get in from this app's own sign-in page now, without an agent: with an owner key, a linked
// identity provider that already knows them, or a mailed link. It asks what is really set up and sends nothing, so it
// says nothing about a mailbox. The owner-claim-status door tells it to the owner's Business (../demo/owner-claim-status.mjs).
import { validateConfig } from '../mail/src/core/validation.mjs';
import { isActiveOperator } from './accounts/roles.mjs';

/** Whether the deployment's mail settings are complete enough to send with. A seed builds its sender only when it sends,
 * so a sender alone does not show that the key, account or relay is there. */
export function mailSettingsComplete({ MAIL_PROVIDER: provider, MAIL_API_KEY: apiKey, MAIL_ACCOUNT_ID: accountId, MAIL_RELAY_URL: relayUrl, EMAIL }) {
  if (!provider || ['none', 'development'].includes(provider)) return false;
  const cloudflare = provider === 'cloudflare';
  try {
    validateConfig({ provider, mode: 'production', apiKey, ...(cloudflare ? { accountId } : {}), ...(provider === 'rer' ? { relayUrl } : {}) }, cloudflare ? { EMAIL } : {});
    return true;
  } catch { return false; }
}

/** `mailReaches(email)` is the app's own answer; `deployment` its settings, where the app hands them over. */
export function ownerWayIn({ config, store, accounts, providers, ownerKey, mailReaches, deployment }) {
  async function provider(ownerId) {
    if (!providers || !await accounts.identityEnabled()) return false;
    for (const link of await providers.links()) if (link.status === 'linked' && await accounts.currentBoundSubject({ personId: ownerId, issuer: link.issuer })) return true;
    return false;
  }
  return async function ownerCanSignIn(ownerId) {
    const owner = await store.operator(ownerId);
    if (owner?.role !== 'owner' || !isActiveOperator(owner, config.allowList)) return false;
    return await ownerKey.held(ownerId) || await provider(ownerId)
      || (!deployment || mailSettingsComplete(deployment)) && await mailReaches(owner.email);
  };
}
