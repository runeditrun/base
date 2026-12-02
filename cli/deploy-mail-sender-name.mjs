import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// The relay shows a sender's tool name as the From name in the owner's inbox, so the tool is named after the
// installation (src/branding.json's name, which rer setup writes, or the APP_NAME it deploys with), not the seed.
// A Business keys senders by name, so a second installation under the same company name (two seeds for one company)
// is "<name> (<seed>)". Names the relay refuses (an @, < or >, a control character, Run Edit Run's own name) are not
// used: the seed's own name is.
const MAX = 80;
const usable = value => typeof value === 'string' && Boolean(value.trim()) && !/[\x00-\x1f\x7f@<>]/.test(value)
 && !/run\s+edit\s+run/i.test(value) && !/runeditrun/i.test(value.normalize('NFKC').replace(/[^\p{L}]/gu, ''));
const plain = value => value.trim().replace(/\s+/g, ' ');

export async function installationName(root, env) {
 let branding;
 try { branding = JSON.parse(await readFile(join(root, 'src/branding.json'), 'utf8')); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
 for (const value of [branding?.name, env?.APP_NAME]) if (usable(value)) return plain(value);
 return undefined;
}

/** Sender names to try, most preferred first; `name` is the seed's product name. */
export function senderNames(name, installation, environment) {
 const tail = environment === 'production' ? '' : ` (${environment})`;
 const fit = (base, suffix = '') => `${base.slice(0, MAX - suffix.length - tail.length).trimEnd()}${suffix}${tail}`;
 if (!installation || plain(installation) === plain(name)) return [fit(name)];
 return [...new Set([fit(installation), fit(installation, ` (${name})`)])];
}
