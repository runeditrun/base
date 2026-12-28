import { pause } from './cancellation.mjs';
import { accountNameRule, assert, hash } from './validation.mjs';
import { definiteProviderRefusal } from './provider.mjs';

/* The account's workers.dev name: `penny-production.<name>.workers.dev`. One name serves every Worker of the account, and
 * a brand-new account has none. A PUT registers it, and the same PUT on an account that has one can move every address
 * in it, so the account is read right before each write and an account that has a name is never sent one.
 * The codes are Cloudflare's: 10007 is documented, Wrangler reads the other two. */
const NONE = 10007, TAKEN = 10031, FREE = 10032;
const said = (error, code) => error.providerRefusal?.errors?.some(item => item.code === code) === true;

/** The name the account has, or null when Cloudflare says it has none. Any other failure is thrown as it is. */
export async function accountName(api) {
  let result;
  try { result = await api.request('/workers/subdomain'); }
  catch (error) {
    // A 404 with another code (a wrong account ID) says nothing about the name.
    if (said(error, NONE) || error.status === 404 && !error.providerRefusal?.errors?.length) return null;
    throw error;
  }
  if (!result?.subdomain) return null;
  assert(typeof result.subdomain === 'string' && accountNameRule.test(result.subdomain), 'invalid-account-subdomain');
  return result.subdomain;
}

/** The name a Worker's address needs. */
export async function requiredAccountName(api) {
  const name = await accountName(api);
  assert(name !== null, 'workers-subdomain-missing');
  return name;
}

const slug = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 56).replace(/-+$/, '');
/** Names to propose, the company's own first: customers read it in every address. Then the same with the account's mark,
 * then one nobody else has. The Business proposes by the same rule, so both name one account alike. */
export function proposedAccountNames(company, accountId) {
  const mark = hash(accountId), own = slug(company);
  return [...(own ? [own, `${own}-${mark.slice(0, 6)}`] : []), `rer-${mark.slice(0, 20)}`];
}

/** Whether somebody else has the name, or undefined when Cloudflare does not say. Only a proposal rests on it. */
export async function accountNameTaken(api, name) {
  try { await api.request(`/workers/subdomains/${name}`); }
  catch (error) { return said(error, TAKEN) ? true : said(error, FREE) ? false : undefined; }
}

/** Registers `name` for an account that has none. The answer is what the account then has, read back from Cloudflare:
 * `{name, registered}` (`registered` is false for a name it had already or got from somebody else meanwhile), or
 * `{taken: true}` when another account has it. A lost answer is settled by reading; it is never sent twice. */
export async function registerAccountName(api, name, { signal, sleep, settleMs = 2000, attempts = 8 } = {}) {
  assert(accountNameRule.test(name), 'invalid-account-subdomain');
  const held = await accountName(api);
  if (held !== null) return { name: held, registered: false };
  let refused;
  // The transport sends a write again only when it never left; by then another attempt may have named the account.
  const beforeRetry = async () => { assert(await accountName(api) === null, 'workers-subdomain-appeared'); };
  try { await api.request('/workers/subdomain', { method: 'PUT', body: { subdomain: name }, beforeRetry }); }
  catch (error) {
    signal?.throwIfAborted();
    if (definiteProviderRefusal(error) && ![408, 429].includes(error.status)) refused = error;
  }
  for (let attempt = 0; ; attempt++) {
    // A second attempt can overtake this one in the moment after it: what the account keeps is the answer.
    if (!refused) await pause(settleMs, signal, sleep);
    let now = null;
    try { now = await accountName(api); }
    catch (error) { signal?.throwIfAborted(); if (refused) throw refused; if (definiteProviderRefusal(error)) throw error; }
    if (now !== null) return { name: now, registered: now === name };
    if (refused) { if (said(refused, TAKEN)) return { taken: true }; throw refused; }
    assert(attempt + 1 < attempts, 'workers-subdomain-unconfirmed');
  }
}
