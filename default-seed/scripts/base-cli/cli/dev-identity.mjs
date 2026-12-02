import { rerInvocation, shared } from './shared.mjs';
import { randomBytes } from 'node:crypto';
import { lstat, open, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { contained } from './project.mjs';
import { invalid, missing, refuse, RerError } from './errors.mjs';
import { loopback } from './parse.mjs';
import { PERSONA_LINK_SECONDS, signPersonaGrant } from '../modules/operator-auth/dev/persona-grant.mjs';

// The per-checkout key gate. Setup writes RER_DEV_KEY (32 random bytes) to
// owner-only .rer/local/ (directory 0700, file 0600); a repeat setup keeps it,
// reset removes it with the rest of .rer/local. Only local runtimes receive it.
export const DEV_KEY_FILE = '.rer/local/dev-key.env';
export const DEV_KEY_HEADER = 'x-rer-dev-key';
// modules/operator-auth/dev/index.mjs DEV_LAYER_MARKER: present in any output
// that bundles the local-only dev layer.
export const DEV_LAYER_MARKER = 'rer-dev-layer:local-only-never-deploy';
export const DEV_AI_MARKER = 'rer-ai-dev:local-only-never-deploy';
const KEY = /^RER_DEV_KEY=([A-Za-z0-9_-]{43,256})\n?$/;

export async function ensureDevKey(root) {
 const existing = await readDevKey(root);
 if (existing) return existing;
 const { privateDirectory, writePrivateFile } = await shared('private-files.mjs');
 const directory = await privateDirectory(root, ['.rer', 'local']), key = randomBytes(32).toString('base64url');
 await writePrivateFile(join(directory, 'dev-key.env'), `RER_DEV_KEY=${key}\n`);
 return key;
}

export async function readDevKey(root) {
 let path; try { path = await contained(root, DEV_KEY_FILE, { privateFile: true }); } catch (error) { if (error.code === 'missing_input') return null; throw error; }
 const { privateDirectory, readPrivateFile } = await shared('private-files.mjs');
 await privateDirectory(root, ['.rer', 'local']);
 const key = KEY.exec(await readPrivateFile(path))?.[1];
 if (!key) throw refuse(`${DEV_KEY_FILE} is malformed. Run ${rerInvocation()} reset --yes, then ${rerInvocation()} setup, for a new key.`);
 return key;
}

export async function requireDevKey(root) {
 const key = await readDevKey(root);
 if (!key) throw missing(`The local dev key ${DEV_KEY_FILE} is missing. Run ${rerInvocation()} setup to create it.`);
 return key;
}

// RER_OPEN carries the key in the fragment only: browsers never send a
// fragment to a server, and the page removes it from the address bar.
export function openUrl(url, key, { path = '/', as, next } = {}) {
 const fragment = new URLSearchParams({ 'rer-dev': key, ...(as ? { as } : {}), ...(next ? { next } : {}) });
 return `${url}${path}#${fragment}`;
}

export async function personaOpenUrl(origin, key, { as, email }, expires = Math.floor(Date.now() / 1000) + PERSONA_LINK_SECONDS) {
 const signature = await signPersonaGrant(key, origin, { as, email: email ?? null, expires });
 const fragment = new URLSearchParams({ 'rer-persona': signature, as, ...(email ? { email } : {}), expires });
 return `${origin}/__dev/key#${fragment}`;
}

export function refuseManagedInstallation(...sources) {
 for (const vars of sources) {
  if (!vars?.RER_INSTALLATION_ID || !vars.RER_MANAGEMENT_ORIGIN) continue;
  let host; try { host = new URL(vars.RER_MANAGEMENT_ORIGIN).hostname.replace(/^\[|\]$/g, ''); } catch {}
  if (!loopback(host)) throw refuse('Dev identity refuses to start beside RER_INSTALLATION_ID with a non-loopback RER_MANAGEMENT_ORIGIN. Remove them from local settings before starting local dev identity.');
 }
}

// Whether the app's entry page redeems a link bound to one person (Base's
// operator-auth dev layer from 18 Nov 2026 on). The page is the keyless,
// loopback-only exchange page; its inline script names each fragment it reads.
export async function entryRedeemsPersona(url, signal) {
 const { appFetch } = await shared('app-fetch.mjs');
 const response = await appFetch(url + '/__dev/key', { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)].filter(Boolean)) });
 if (!response.ok) { await response.body?.cancel(); throw refuse(`The application did not serve its local entry page (HTTP ${response.status}). Check its local-only entry.`); }
 return (await response.text()).includes('rer-persona');
}

// The persona list the running app declares, read with the key header.
export async function resolvePersona(url, key, as, signal) {
 const { appFetch } = await shared('app-fetch.mjs');
 const response = await appFetch(url + '/__dev/personas', { headers: { [DEV_KEY_HEADER]: key }, signal: AbortSignal.any([signal, AbortSignal.timeout(10000)].filter(Boolean)) });
 if (!response.ok) { await response.body?.cancel(); throw refuse(`The application did not serve dev identity (HTTP ${response.status}). Check its local-only entry.`); }
 const personas = await response.json(), email = as.toLowerCase(), persona = personas.find(entry => entry.as === as || (as.includes('@') && entry.email?.toLowerCase() === email));
 if (persona) return persona;
 // The people rer can sign in as: each persona with its email, then every
 // invited or active person in this checkout's local database by email.
 const valid = personas.map(entry => entry.as === entry.email || !entry.email ? entry.as : `${entry.as} (${entry.email})`).join(', ');
 if (!as.includes('@')) throw invalid(`Dev persona ${as} is unavailable for sign-in. Run ${rerInvocation()} dev --as with one of: ${valid}. If this account is inactive, ask an owner or administrator to reactivate it first.`);
 throw invalid(`No one with the email ${as} can sign in to this app locally. ${rerInvocation()} dev --as takes one of: ${valid}. If this account is inactive, ask an owner or administrator to reactivate it. Someone added only to the app's own records can sign in once the app invites them (its Invite action, which sends no mail locally); then run ${rerInvocation()} dev --as ${as} again.`);
}

// A persona the app signs in and then turns away (401 or 403 on its own pages:
// an account its records do not let in yet) is named with the personas that do
// open it, each tried with the key header the way rer dev signs one in.
export async function refusedPersona(url, key, persona, refusal, signal) {
 const { appFetch } = await shared('app-fetch.mjs');
 const bounded = () => AbortSignal.any([signal, AbortSignal.timeout(10000)].filter(Boolean));
 const response = await appFetch(url + '/__dev/personas', { headers: { [DEV_KEY_HEADER]: key }, signal: bounded() });
 const personas = response.ok ? await response.json() : (await response.body?.cancel(), []);
 const opens = async as => {
  const cookies = new Map();
  let next = new URL(`/auth/dev/enter?as=${encodeURIComponent(as)}`, url);
  for (let hop = 0; hop < 8 && next.origin === new URL(url).origin; hop++) {
   const reply = await appFetch(next, { redirect: 'manual', signal: bounded(), headers: { accept: 'text/html', [DEV_KEY_HEADER]: key, ...(cookies.size ? { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') } : {}) } });
   for (const line of reply.headers.getSetCookie()) { const [pair] = line.split(';'), at = pair.indexOf('='); if (at > 0) cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1)); }
   await reply.body?.cancel();
   const location = reply.headers.get('location');
   if (![301, 302, 303, 307, 308].includes(reply.status) || !location) return reply.ok;
   next = new URL(location, next);
  }
  return false;
 };
 const label = entry => entry.email && entry.email !== entry.as ? `${entry.as} (${entry.email})` : entry.as;
 const open = [];
 for (const entry of personas) if (entry.email && entry.as !== persona.as && await opens(entry.as)) open.push(entry);
 const next = open.length
  ? `Personas that open it: ${open.map(label).join(', ')}. Run ${rerInvocation()} dev --as ${open[0].as} instead, or have an owner give ${label(persona)} access in the app first.`
  : `No persona this app declares opens it. Have an owner give ${label(persona)} access in the app, then run ${rerInvocation()} dev --as ${persona.as} again.`;
 return new RerError('persona_refused', `The app signed in ${label(persona)}, then ${refusal.destination} answered HTTP ${refusal.status} on every load: the app's own records do not let this account in. No ready link was announced. ${next}`, 1);
}

// rer build refuses output that bundles the dev layer, naming the file.
export async function refuseDevLayerOutput(root, devIdentity) {
 const markers = [DEV_LAYER_MARKER, DEV_AI_MARKER].map(value => Buffer.from(value));
 async function walk(path) {
  let status; try { status = await lstat(path); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (status.isDirectory()) { for (const entry of (await readdir(path)).sort()) await walk(join(path, entry)); return; }
  if (!status.isFile()) return;
  const file = await open(path, 'r');
  try { const bytes = await file.readFile(); if (markers.some(marker => bytes.includes(marker))) throw refuse(`The build output contains the local-only dev layer: ${relative(root, path)}. Import dev modules only from the local entry ${devIdentity?.entry ?? 'server.dev'}.`); }
  finally { await file.close(); }
 }
 for (const output of devIdentity?.output ?? ['dist']) await walk(await contained(root, output, { optional: true }));
}
