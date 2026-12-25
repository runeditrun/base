import { httpsOrigin } from './public-origin.mjs';

const issuer = 'RER_OWNER_CLAIM_ISSUER';
const installation = 'RER_OWNER_CLAIM_INSTALLATION_ID';
const origin = 'RER_OWNER_CLAIM_APP_ORIGIN';

/** Under the owner-state lock: the given settings agree with each other and with this Worker's address. Returns the
 * settings the record, the serving version and an unsettled change hold, whose pairing may be another one
 * (pairing-move.mjs). Native receipts may omit config, and older secret_text bindings expose names only. */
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
  const pending = state.pendingSecret?.vars ?? {};
  const check = (name, expected) => {
    if (typeof expected === 'string' && expected.trim() && pairing[name] !== expected) throw pairingMismatch(state, name);
  };
  // The declared public origin can be a custom domain while the receipt's health address is workers.dev.
  const configured = originVar ? [recorded[originVar], serving[originVar]].map(httpsOrigin).filter(Boolean) : [];
  for (const held of [recorded, serving, pending]) {
    // A tool that moved still holds the pairing of its former address. Its own public origin, which only its deploy sets, decides below.
    if (held === pending || !configured.length) check(origin, held[origin]);
    // Without an installation ID beside it, another issuer names no pairing the owner could agree to end.
    if (!held[installation]) check(issuer, held[issuer]);
  }
  if (configured.length) {
    for (const address of configured) check(origin, address);
  } else {
    // Without a recorded address the kit resolves the owned Worker's workers.dev origin. This
    // identifies a workers.dev destination, but cannot confirm or disprove a custom-domain alias.
    const workersDev = new URL(pairing[origin]).hostname.endsWith('.workers.dev');
    check(origin, httpsOrigin(state.receipt.origin) ?? (workersDev ? targetOrigin : undefined));
  }
  return {recorded, serving, pending};
}

export function pairingMismatch(state, name) {
  return Object.assign(new Error('pairing-identity-mismatch'), {resource:name,
    detail:`Use the app.pair trust file for Worker ${state.worker} in the ${state.environment} environment. Check its installation ID and app address in Business.`});
}
