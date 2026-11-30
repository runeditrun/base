import { open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { resolve } from 'node:path';
import { LOCAL_ONLY_KEYS } from './owner.mjs';

// A global CLI can call into a checkout's separate, vendored deploy adapter.
const policyKey = Symbol.for('rer.deploy.env-file-policy');
const callerCredentials = globalThis[policyKey] ??= new AsyncLocalStorage();
export const hasCallerCloudflareCredential = () => callerCredentials.getStore() ??
  Boolean(process.env.CLOUDFLARE_API_TOKEN?.trim() || process.env.CLOUDFLARE_ACCOUNT_ID?.trim());

// Nested reads must use the caller's environment even after a standalone deploy
// has made its file credentials available to hooks in process.env.
export const withDeployEnvFilePolicy = action => callerCredentials.run(hasCallerCloudflareCredential(), action);

export class CloudflareEnvFileError extends Error {
  constructor(file, line, key) {
    super(`${file}:${line} assigns ${key}, which is refused when the caller supplies Cloudflare credentials. Remove CLOUDFLARE_* and CF_* entries from the file and retry.`);
  }
}

/** A deploy's private settings file: an owned 0600 regular file of KEY=VALUE lines
 * (blank lines and # comments allowed, one optional pair of double quotes). */
export async function readDeployEnvFile(root, envFile, localOnlyKeys = []) {
  const handle = await open(resolve(root, envFile), constants.O_RDONLY | constants.O_NOFOLLOW);
  let encoded;
  try {
    const status = await handle.stat();
    if (!status.isFile() || status.nlink !== 1 || (status.mode & 0o077) !== 0 || (process.getuid && status.uid !== process.getuid())) throw new Error('Deploy env file must be an owned private regular file (0600)');
    encoded = await handle.readFile('utf8');
  } finally { await handle.close(); }
  const settings = {};
  const protectedInputs = hasCallerCloudflareCredential();
  for (const [index, line] of encoded.split(/\r?\n/).entries()) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match) throw new Error('Invalid deploy env file');
    if (protectedInputs && /^(CLOUDFLARE_|CF_)/.test(match[1])) throw new CloudflareEnvFileError(envFile, index + 1, match[1]);
    if (Object.hasOwn(settings, match[1])) throw new Error('Repeated deploy env key');
    settings[match[1]] = match[2].replace(/^"(.*)"$/, '$1');
  }
  const local = [...LOCAL_ONLY_KEYS, ...localOnlyKeys].find(key => Object.hasOwn(settings, key));
  if (local) throw new Error(`Local-only key ${local} is refused for deploy; remove it from the file`);
  return settings;
}
