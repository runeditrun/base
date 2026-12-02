import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { refuse } from './errors.mjs';

// The relay shows a sender's tool name as the From name in the owner's inbox, so the tool is named after the
// installation (the name rer setup writes to src/branding.json), not the seed. A Business keys senders by name, so a
// second installation under the same company name (two seeds for one company) is "<name> (<seed>)". A name the relay
// refuses (an @, < or >, a control character, Run Edit Run's own name) is not used: the seed's own name is.
const MAX = 80;
const usable = value => typeof value === 'string' && Boolean(value.trim()) && value.length <= MAX && !/[\x00-\x1f\x7f@<>]/.test(value)
 && !/run\s+edit\s+run/i.test(value) && !/runeditrun/i.test(value.normalize('NFKC').replace(/[^\p{L}]/gu, ''));
const plain = value => value.trim().replace(/\s+/g, ' ');

export async function installationName(root) {
 let text;
 try { text = await readFile(join(root, 'src/branding.json'), 'utf8'); } catch (error) { if (error?.code === 'ENOENT') return undefined; throw error; }
 let branding;
 try { branding = JSON.parse(text); } catch (error) { throw refuse(`src/branding.json is not valid JSON (${error.message}). Nothing was built or uploaded. Fix it and deploy again.`); }
 return typeof branding?.name === 'string' && branding.name.trim() ? plain(branding.name) : undefined;
}

/** Sender names to try, most preferred first; `name` is the seed's product name. */
export function senderNames(name, installation, environment) {
 const tail = environment === 'production' ? '' : ` (${environment})`;
 const fit = (base, suffix = '') => `${base.slice(0, Math.max(0, MAX - suffix.length - tail.length)).trimEnd()}${suffix}${tail}`.slice(0, MAX);
 const seed = fit(name);
 if (!installation || plain(installation) === plain(name)) return [seed];
 const named = [...new Set([fit(installation), fit(installation, ` (${name})`)])].filter(usable);
 return named.length ? named : [seed];
}
