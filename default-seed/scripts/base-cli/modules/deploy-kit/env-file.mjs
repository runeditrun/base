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
    const reason = `${file}:${line} assigns ${key}, which is refused when the caller supplies Cloudflare credentials.`;
    super(`${reason} Remove CLOUDFLARE_* and CF_* entries from the file and retry.`);
    this.reason = reason;
  }
}

// A line the file cannot hold, named by file and line. It never carries the line's text: a value may be a credential.
export class EnvFileSyntaxError extends Error {
  constructor(file, line, problem) { super(`${file}:${line} ${problem}`); }
}

export class EnvFilePrivacyError extends Error {
  constructor(file) {
    super('Deploy env file must be an owned private regular file (0600)');
    this.path = file;
  }
}

/** A deploy's private settings file: an owned 0600 regular file of KEY=VALUE lines
 * (blank lines and # comments allowed, one optional pair of double or single quotes around a value, as a shell file
 * writes it; the quotes are not part of the value). */
export async function readDeployEnvFile(root, envFile, localOnlyKeys = []) {
  const handle = await open(resolve(root, envFile), constants.O_RDONLY | constants.O_NOFOLLOW);
  let encoded;
  try {
    const status = await handle.stat();
    if (!status.isFile() || status.nlink !== 1 || (status.mode & 0o077) !== 0 || (process.getuid && status.uid !== process.getuid())) throw new EnvFilePrivacyError(envFile);
    encoded = await handle.readFile('utf8');
  } finally { await handle.close(); }
  const settings = {}, lines = {};
  const protectedInputs = hasCallerCloudflareCredential();
  for (const [index, line] of encoded.split(/\r?\n/).entries()) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match) throw new EnvFileSyntaxError(envFile, index + 1, 'is not a NAME=VALUE line (a name is capital letters, digits and _ and starts with a letter; no spaces around =, no export prefix; # starts a comment line)');
    if (protectedInputs && /^(CLOUDFLARE_|CF_)/.test(match[1])) throw new CloudflareEnvFileError(envFile, index + 1, match[1]);
    if (Object.hasOwn(settings, match[1])) throw new EnvFileSyntaxError(envFile, index + 1, `sets ${match[1]} again (first set on line ${lines[match[1]]}); keep one line per name`);
    lines[match[1]] = index + 1;
    settings[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  const local = [...LOCAL_ONLY_KEYS, ...localOnlyKeys].find(key => Object.hasOwn(settings, key));
  if (local) throw new Error(`Local-only key ${local} is refused for deploy; remove it from the file`);
  return settings;
}

/** Several --env-file files read as one: a name set in two of them is refused. */
export async function readDeployEnvFiles(root, envFiles, localOnlyKeys = []) {
  const settings = {};
  for (const envFile of envFiles) for (const [name, value] of Object.entries(await readDeployEnvFile(root, envFile, localOnlyKeys))) {
    if (Object.hasOwn(settings, name)) throw new Error(`${envFile} sets ${name} again (an earlier --env-file sets it); keep one line per name`);
    settings[name] = value;
  }
  return settings;
}
