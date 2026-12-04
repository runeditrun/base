import { assert, identifier } from './validation.mjs';

/** A seed whose public form checks visitors with Cloudflare Turnstile declares the widget it needs in deploy.json:
 * `"turnstile": {"siteKey": "TURNSTILE_SITE_KEY", "secret": "TURNSTILE_SECRET"}`, two of its declared secrets. After the
 * upload rer makes sure the Worker holds both, for a widget on the Worker's own host names. */
export function turnstileNeed(declaration) {
  const need = declaration?.turnstile;
  if (need === undefined) return undefined;
  const secrets = Array.isArray(declaration.secrets) ? declaration.secrets.map(item => item?.binding) : [];
  assert(need && typeof need === 'object' && !Array.isArray(need) && Object.keys(need).every(key => ['siteKey','secret'].includes(key))
    && identifier(need.siteKey) && identifier(need.secret) && need.siteKey !== need.secret
    && secrets.includes(need.siteKey) && secrets.includes(need.secret), 'invalid-turnstile-declaration');
  return {siteKey:need.siteKey, secret:need.secret};
}
