import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { containedInput } from '../modules/demo/input-path.mjs';
import { readOperations } from '../operations/operations.mjs';
import { invalid, missing, refuse } from './errors.mjs';
import { activatePortabilityRuntime } from './portability-runtime.mjs';
import { redactHomePaths } from './redact-home.mjs';
import { shared } from './shared.mjs';

export function contained(root, path, options = {}) {
 return containedInput(root, path, { ...options, refuse, missing });
}

export async function resolveProject(root) {
 root = await realpath(root);
 let loaded;
 try { loaded = await readOperations(root); } catch (error) {
  if (error.code === 'ENOENT' && error.adapterPath) {
   throw missing(await adapterDiagnostic(error.adapterPath, resolve(root, error.adapterPath), error));
  }
  if (error.code === 'ENOENT') throw missing('OPERATIONS.json or a declared input is missing. See the project operating documentation.');
  throw invalid('Malformed operations descriptor or unsafe input. Correct OPERATIONS.json and its contained inputs.');
 }
 const marker = loaded.descriptor.seedContract;
 let adapter;
 if (marker) {
  const file = await contained(root, marker.adapter);
  activatePortabilityRuntime();
  try { adapter = (await import(pathToFileURL(file))).commandAdapter; }
  catch (error) { throw invalid(await adapterDiagnostic(marker.adapter, file, error)); }
 }
 return { root, ...loaded, profile: marker ? 'first-party' : 'independent', adapter };
}

async function adapterDiagnostic(declared, file, error) {
 const { createRedaction, credentialValues } = await shared('redaction.mjs');
 const { addSecrets, redact } = createRedaction();
 // Shell PWD names the checkout, despite matching the password shorthand.
 addSecrets(credentialValues({ ...process.env, PWD: undefined }));
 const clean = text => redactHomePaths(redact(text));
 const reason = clean(String(error?.message ?? error).split(/[\r\n\u2028\u2029]/, 1)[0]);
 return `Could not load the declared adapter ${JSON.stringify(clean(declared))} (resolved to ${JSON.stringify(clean(file))}). ${reason}`;
}

// Only the descriptor marker distinguishes package forwarding from a raw
// independent tail. Schema validation and adapter imports happen after parsing.
export async function parsingProfile(root) {
 try { const descriptor=JSON.parse(await readFile(resolve(root,'OPERATIONS.json'),'utf8'));return descriptor.version===2&&!descriptor.seedContract?'independent':'first-party'; }
 catch { return 'first-party'; } // Help still works with absent/broken metadata.
}

export async function readPackage(root) {
 try { return JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')); }
 catch { return {}; }
}
