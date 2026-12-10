import { assert, identifier } from './validation.mjs';

// This public setting changes only originVar, never the deployment target. Unset or empty, the origin stays workers.dev.
export function publicOrigin(declaration, env = {}) {
  const setting = declaration.publicOriginSetting;
  if (setting === undefined) return undefined;
  assert(identifier(setting) && identifier(declaration.originVar), 'invalid-public-origin-setting');
  const value = env[setting];
  if (value === undefined || typeof value === 'string' && !value.trim()) return undefined;
  // Check the input as well as URL's result: URL normalizes away empty query,
  // fragment, dot paths, backslashes and whitespace that must be refused.
  assert(typeof value === 'string' && /^https:\/\/(?:\[[0-9a-fA-F:.]+\]|[^:/?#@\\\s]+)(?::[0-9]+)?$/.test(value), 'invalid-public-origin');
  let url;
  try { url = new URL(value); } catch { throw new Error('invalid-public-origin'); }
  assert(url.protocol === 'https:' && url.hostname && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash, 'invalid-public-origin');
  return url.origin;
}

export function httpsOrigin(value) {
 if (typeof value !== 'string') return undefined;
 try {
  const url = new URL(value);
  // A deployment answers on HTTPS; a loopback address is a local stand-in for one.
  const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return (url.protocol === 'https:' || loopback) && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash ? url.origin : undefined;
 } catch { return undefined; }
}
