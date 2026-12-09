import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { regularBytes } from '../modules/deploy-kit/artifact.mjs';
import { refuse } from './errors.mjs';

// An operator-approved expected deploy: expected-deploy.json in RER_DEPLOY_CONTROL, written by
// `rer deploy --expect-release` from a verified signed deployment-build attestation and this
// installation's declared public build inputs. When present, the isolated controller uploads only
// a prepared product with exactly these bytes. RER_DEPLOY_EXPECTED=required makes it mandatory.
export const EXPECTED_FILE = 'expected-deploy.json';
// @2: migrations carry the reviewed rewrites the ledger accepts, and the payload size is validated.
// Earlier records (@1) bound neither and are refused.
export const EXPECTED_SCHEMA = 'runeditrun/expected-deploy@2';
export const ATTESTATION_SCHEMA = 'runeditrun/deployment-build@1';
// The signed Release asset: canonical JSON of the reference build's artifact and declaration.
export const PAYLOAD_SCHEMA = 'runeditrun/deployment-artifact@1';
export const payloadName = tag => `rer-deployment-artifact-${tag}.json`;

const hex = (value, length = 64) => typeof value === 'string' && value.length === length && /^[a-f0-9]+$/.test(value);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys, optional = []) => record(value) && Object.keys(value).every(key => keys.includes(key) || optional.includes(key))
 && keys.every(key => Object.hasOwn(value, key));
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(value);
const sortKeys = value => Array.isArray(value) ? value.map(sortKeys) : record(value)
 ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys(value[key])])) : value;
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const canonicalSha256 = value => sha256(JSON.stringify(sortKeys(value)));

/** The signed payload's custody descriptor: its exact asset name for the release tag, digest and positive byte size. */
export const validPayload = (payload, tag) => exact(payload, ['name', 'sha256', 'size']) && text(tag) && payload.name === payloadName(tag)
 && hex(payload.sha256) && Number.isSafeInteger(payload.size) && payload.size > 0;
/** The deployment payload bytes of a built product, exactly as the publisher's Release asset holds them. */
export const deploymentPayload = product => Buffer.from(JSON.stringify(sortKeys({schema:PAYLOAD_SCHEMA, artifact:product.artifact, declaration:product.declaration})));

/**
 * The digest inventory of a prepared Worker artifact: exactly what the provider would be sent, and
 * each migration's history rule as the ledger applies it: the digest of the SQL that would run, and
 * the sorted digests of earlier bytes a reviewed rewrite lets an applied row hold instead.
 */
export function inventory(artifact) {
 const files = list => list.map(({path, base64}) => {
  const bytes = Buffer.from(base64, 'base64');
  return {path, sha256:sha256(bytes), size:bytes.length};
 }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
 return {main:artifact.main, limits:artifact.limits ?? null, source:artifact.source, modules:files(artifact.modules), assets:files(artifact.assets),
  // A migration's digest is taken from the SQL that would be applied, never from its label.
  // An owner ledger's file names its ledger, which decides the table that records it.
  migrations:artifact.migrations.map(({binding, ledger, name, sql, rewrites}) => ({binding, ...(ledger === undefined ? {} : {ledger}), name, sha256:typeof sql === 'string' ? sha256(sql) : 'missing',
   rewrites:[...new Set((rewrites ?? []).map(rewrite => rewrite?.from))].sort()}))};
}

/** What a deployment-build@1 inventory covers: no migration rewrites (the signed payload digest covers those). */
export const attestedInventory = value => ({...value, migrations:value.migrations.map(({binding, ledger, name, sha256}) => ({binding, ...(ledger === undefined ? {} : {ledger}), name, sha256}))});
const migrationKey = item => item.binding + '/' + (item.ledger === undefined ? '' : item.ledger + '/') + item.name;

/** A well-formed digest inventory: as an attestation records it, or with `rewrites` as an expected deploy records it. */
export function validInventory(value, {rewrites = false} = {}) {
 const file = item => exact(item, ['path', 'sha256', 'size']) && text(item.path) && hex(item.sha256) && Number.isSafeInteger(item.size) && item.size >= 0;
 const unique = list => new Set(list.map(item => item.path)).size === list.length;
 return exact(value, ['main', 'limits', 'source', 'modules', 'assets', 'migrations']) && text(value.main)
  && (value.limits === null || record(value.limits)) && exact(value.source, ['sha', 'tree'], ['version']) && hex(value.source.sha, 40) && hex(value.source.tree, 40)
  && (value.source.version === undefined || text(value.source.version))
  && Array.isArray(value.modules) && value.modules.length > 0 && value.modules.every(file) && unique(value.modules)
  && Array.isArray(value.assets) && value.assets.every(file) && unique(value.assets)
  && Array.isArray(value.migrations) && value.migrations.every(item => exact(item, ['binding', 'name', 'sha256', ...(rewrites ? ['rewrites'] : [])], ['ledger'])
   && text(item.binding) && text(item.name) && hex(item.sha256) && (item.ledger === undefined || /^[A-Za-z_][A-Za-z0-9_]*$/.test(item.ledger))
   && (!rewrites || validRewrites(item.rewrites, item.sha256)))
  && new Set(value.migrations.map(migrationKey)).size === value.migrations.length;
}
const validRewrites = (list, current) => Array.isArray(list) && list.every((from, index) => hex(from) && from !== current && (index === 0 || list[index - 1] < from));

/** Every difference between two inventories, by kind and path. */
export function differences(a, b) {
 const flat = inv => new Map([['main', inv.main], ['limits', JSON.stringify(sortKeys(inv.limits))], ['source', JSON.stringify(sortKeys(inv.source))],
  ...inv.modules.map(f => ['worker/' + f.path, f.sha256 + ':' + f.size]), ...inv.assets.map(f => ['asset/' + f.path, f.sha256 + ':' + f.size]),
  ...inv.migrations.map(m => ['migration/' + migrationKey(m), [m.sha256, ...(m.rewrites ?? [])].join(' ')])]);
 const x = flat(a), y = flat(b);
 return [...new Set([...x.keys(), ...y.keys()])].filter(key => x.get(key) !== y.get(key)).sort();
}

export const summary = list => `${list.length} difference${list.length === 1 ? '' : 's'}, first ${list.slice(0, 3).join(', ')}`;

/** A well-formed expected deploy record, as rer deploy --expect-release writes it and the deploy reads it. */
export function validExpected(value) {
 return exact(value, ['schema', 'release', 'target', 'source', 'publicFiles', 'declarationSha256', 'artifact'])
  && value.schema === EXPECTED_SCHEMA
  && exact(value.release, ['project', 'version', 'tag', 'statementSha256', 'keyId', 'anchorsEnvironment', 'attestationSha256', 'payload'])
  && text(value.release.project) && text(value.release.version) && text(value.release.tag) && hex(value.release.statementSha256)
  && text(value.release.keyId) && ['production', 'test'].includes(value.release.anchorsEnvironment) && hex(value.release.attestationSha256)
  && validPayload(value.release.payload, value.release.tag)
  && exact(value.target, ['project', 'worker', 'environment']) && [value.target.project, value.target.worker, value.target.environment].every(text)
  && exact(value.source, ['sha', 'tree']) && hex(value.source.sha, 40) && hex(value.source.tree, 40)
  && record(value.publicFiles) && Object.entries(value.publicFiles).every(([path, digest]) => text(path) && hex(digest))
  && hex(value.declarationSha256) && validInventory(value.artifact, {rewrites:true})
  && value.artifact.source.sha === value.source.sha && value.artifact.source.tree === value.source.tree;
}

/**
 * Read the control directory's expected deploy before any provider request. Absent, it returns
 * undefined unless the caller requires one. A present record that is not a well-formed expected
 * deploy is always refused, so a damaged approval can never silently lift the binding.
 */
export async function readExpectedDeploy(control, {required = false} = {}) {
 const path = join(control, EXPECTED_FILE);
 const present = await lstat(path).then(() => true, error => { if (error.code !== 'ENOENT') throw error; return false; });
 if (!present) {
  if (required) throw refuse(`This deploy requires an operator-approved ${EXPECTED_FILE} in RER_DEPLOY_CONTROL. Prepare it with rer deploy --expect-release before deploying. Nothing was built or uploaded.`);
  return;
 }
 let expected;
 try { expected = JSON.parse(await regularBytes(path, 8 * 1024 ** 2)); } catch { expected = undefined; }
 if (!validExpected(expected)) throw refuse(`${EXPECTED_FILE} in RER_DEPLOY_CONTROL is not a valid expected deploy record. Prepare it again with rer deploy --expect-release. Nothing was built or uploaded.`);
 return expected;
}

/** Before any provider request: the approval names this installation and this committed source. */
export function checkExpectedTarget(expected, {target, environment, source}) {
 if (expected.target.project !== target.project || expected.target.worker !== target.worker || expected.target.environment !== environment)
  throw refuse('The operator-approved expected deploy names a different project, Worker or environment. Nothing was built or uploaded.');
 if (expected.source.sha !== source?.sha || expected.source.tree !== source?.tree)
  throw refuse('The checkout is not the committed source of the operator-approved expected deploy. Nothing was built or uploaded.');
}

export const publicFileDigests = publicFiles => Object.fromEntries(Object.keys(publicFiles).sort().map(path => [path, sha256(Buffer.from(publicFiles[path]))]));

/** Before the build: this installation's brand and first-run inputs are the approved ones. */
export function checkExpectedPublicFiles(expected, publicFiles) {
 if (JSON.stringify(publicFileDigests(publicFiles)) !== JSON.stringify(sortKeys(expected.publicFiles)))
  throw refuse('This installation’s brand or first-run inputs differ from those of the operator-approved expected deploy. Nothing was built or uploaded.');
}

/** After the build, before any provider write: the prepared bytes are exactly the approved bytes. */
export function checkExpectedProduct(product, expected) {
 const differ = differences(inventory(product.artifact), expected.artifact);
 if (canonicalSha256(product.declaration) !== expected.declarationSha256) differ.push('declaration');
 if (differ.length) throw refuse(`The prepared deployment differs from the operator-approved expected build (${summary(differ)}). Nothing was uploaded.`);
}
