import { readFile, readdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseHookPreflight, parseOwnerDeclaration } from '../modules/deploy-kit/declaration.mjs';
import { parseJsonc } from '../modules/deploy-kit/jsonc.mjs';
import { ownerWorkerName } from '../modules/deploy-kit/owner.mjs';
import { contained } from './project.mjs';
import { invalid, refuse, RerError } from './errors.mjs';

function targetError(error) {
 return {
  'invalid-owner-environment': 'Invalid deployment environment: use at most 32 characters, starting with a lowercase letter, with lowercase letters or digits separated by single hyphens.',
  'invalid-owner-project': 'Invalid deployment project in the deploy declaration: use a lowercase project name, optionally preceded by its owner and a slash.',
  'owner-name-too-long': 'A derived deployment name is longer than 63 characters.',
 }[error.message];
}

export function deploymentWorker(declaration, options) {
 try { return ownerWorkerName(declaration.project, options.environment ?? 'production'); }
 catch (error) {
  const message = targetError(error);
  if (message) throw invalid(`${message} Nothing was uploaded.`);
  throw error;
 }
}

// The rule a deploy puts to its environment's name, for a command that only reads a deployment.
export function checkEnvironmentName(environment, did) {
 try { ownerWorkerName('tool', environment); }
 catch (error) { throw invalid(`${targetError(error)} ${did}`); }
}

async function checked(source, path, environment, localOnlyKeys, parse = parseOwnerDeclaration) {
 try { return await parse(source, {declarationPath:path, environment, localOnlyKeys}); }
 catch (error) {
  if (error instanceof RerError) throw error;
  if (['duplicate-deploy-binding-field','duplicate-import-door-binding','invalid-import-door-value'].includes(error.code))
   throw new RerError(error.code, `${path}: ${error.message}`, 2);
  if (error.message === 'local-only-binding') throw refuse(`${path} names the local-only key ${error.resource.slice('binding:'.length)} as a deploy binding or secret. Remove it; local dev keys never reach a deployment.`);
  const target = targetError(error);
  if (target) throw invalid(`${target} Nothing was uploaded.`);
  const rule = /^[a-z][a-z0-9-]+$/.test(error.message) ? ` ${error.message}` : '';
  const failure = invalid(`Malformed owner-account deploy declaration in ${path}.${rule}${error.resource ? ' (' + error.resource + ')' : ''}${error.detail ? ' ' + error.detail : ''}`);
  // An invalid declaration can also block validation of a prior upload.
  // Keep only fixed rules, including the value-free detail from domainMailIssue.
  if (error.message === 'invalid-public-settings') failure.pendingReason = 'invalid-public-settings: publicSettings must be an array of unique uppercase setting names.';
  if (error.message === 'invalid-email-binding' && error.resource === 'send_email:EMAIL') failure.pendingReason = error.detail;
  throw failure;
 }
}

// Discovery recognizes a declaration by its fields, independently of whether
// their values are valid. Each candidate must pass strict validation.
function looksLikeDeclaration(source) {
 let keys;
 try { keys = new Set(Object.keys(JSON.parse(source) ?? {})); }
 catch {
  keys = new Set();
  // An identifiable declaration with a syntax error still owns its failure.
  try { parseJsonc(source, path => { if (path.length === 1) keys.add(path[0]); }); } catch {}
 }
 return keys.has('compatibilityDate') && (keys.has('project') || keys.has('version')) ||
  keys.has('project') && keys.has('version') && ['d1','r2','kv','services','queues','durableObjects','originVar','secrets'].some(key => keys.has(key));
}

const ownerFilename = path => ['deploy.json', 'deploy-owner.json'].includes(basename(path));

export async function declarationFor(root, adapter = {}, options = {}, {declarationPath, hookPreflight, localOnlyKeys = adapter.localOnlyKeys} = {}) {
 const {environment} = options;
 // Reopen the exact file selected before tool checks. An owner declaration
 // must still be complete even if the hook could use a projection.
 const explicit = declarationPath ?? adapter.deployDeclaration ?? adapter.deploy?.declaration;
 if (explicit !== undefined) {
  const customDryRun = options.verb === 'deploy' && options.dryRun === true && !options.site && !options.demo
   && (options.platform ?? 'workers') === 'workers' && typeof adapter.deploy === 'function' && !adapter.deploy.managesHostedOwner;
  const allowProjection = customDryRun && (declarationPath === undefined || hookPreflight) && typeof explicit === 'string' && !ownerFilename(explicit);
  const parse = allowProjection ? parseHookPreflight : parseOwnerDeclaration;
  return readSelection(root, explicit, {environment, localOnlyKeys}, parse);
 }
 const paths = (await readdir(root)).filter(path => path.endsWith('.json') && path !== adapter.site?.declaration);
 const matches = [];
 for (const path of paths) {
  const required = ownerFilename(path);
  let source;
  try { source = await readFile(await contained(root, path), 'utf8'); }
  catch (error) { if (required) throw error; continue; }
  if (required || looksLikeDeclaration(source))
   matches.push({path, value:await checked(source, path, environment, localOnlyKeys)});
 }
 if (matches.length !== 1) throw refuse('A single owner-account deploy declaration is required. Declare deployDeclaration on the adapter; missing or ambiguous declarations cannot be used safely.');
 return matches[0];
}

export function readDeployDeclaration(root, path, options) {
 return readSelection(root, path, options, parseOwnerDeclaration);
}

async function readSelection(root, path, {environment, localOnlyKeys} = {}, parse) {
 const source = await readFile(await contained(root, path), 'utf8');
 const value = await checked(source, path, environment, localOnlyKeys, parse);
 return Object.hasOwn(value, 'version') ? {path, value} : {path, value, hookPreflight:true};
}
