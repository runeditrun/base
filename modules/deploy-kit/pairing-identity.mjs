import { httpsOrigin } from './public-origin.mjs';

const issuer = 'RER_OWNER_CLAIM_ISSUER';
const installation = 'RER_OWNER_CLAIM_INSTALLATION_ID';
const origin = 'RER_OWNER_CLAIM_APP_ORIGIN';

// Under the owner-state lock. Native receipts may omit config, and older secret_text bindings
// expose names only. The first pairing establishes an installation ID if none can be read.
export function checkPairingIdentity(pairing, originVar, state, live, targetOrigin) {
  // app.pair emits this tuple in both the settings trust and the owner claim. Read only the
  // incoming app.pair document here: older installed settings trusts may use a Business/app subject.
  let trust;
  try { trust = JSON.parse(pairing.RER_BUSINESS_TRUST); } catch { trust = null; }
  if (trust?.v !== 1 || trust.issuer !== pairing[issuer] || trust.subject !== pairing[installation] || trust.audience !== pairing[origin]
    || httpsOrigin(pairing[issuer]) !== pairing[issuer] || httpsOrigin(pairing[origin]) !== pairing[origin]) {
    throw Object.assign(new Error('pairing-trust-identity-mismatch'), {
      detail: 'Use the five settings together from the same app.pair trust file. Its issuer, installation ID and app origin must agree.'
    });
  }
  const recorded = state.receipt.config?.vars ?? {};
  const serving = Object.fromEntries((live?.version.resources.bindings ?? [])
    .filter(row => row.type === 'plain_text').map(row => [row.name, row.text]));
  const check = (name, expected) => {
    if (typeof expected === 'string' && expected.trim() && pairing[name] !== expected) {
      const error = new Error('pairing-identity-mismatch');
      error.resource = name;
      error.detail = `Use the app.pair trust file for Worker ${state.worker} in the ${state.environment} environment. Check its installation ID and app address in Business.`;
      throw error;
    }
  };
  // The declared public origin can be a custom domain while the receipt's health address is workers.dev.
  const configured = originVar ? [recorded[originVar], serving[originVar]].map(httpsOrigin).filter(Boolean) : [];
  for (const name of [issuer, installation, origin]) {
    check(name, state.pendingSecret?.vars?.[name]);
    // A tool that moved still holds the pairing of its former address. Its own public origin, which only its deploy sets, decides below.
    if (name === origin && configured.length) continue;
    check(name, recorded[name]);
    check(name, serving[name]);
  }
  if (configured.length) {
    for (const address of configured) check(origin, address);
  } else {
    // Without a recorded address the kit resolves the owned Worker's workers.dev origin. This
    // identifies a workers.dev destination, but cannot confirm or disprove a custom-domain alias.
    const workersDev = new URL(pairing[origin]).hostname.endsWith('.workers.dev');
    check(origin, httpsOrigin(state.receipt.origin) ?? (workersDev ? targetOrigin : undefined));
  }
}
