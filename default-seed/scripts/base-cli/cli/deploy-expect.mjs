import { randomUUID } from 'node:crypto';
import { lstat, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readDeployEnvFile } from '../modules/deploy-kit/env-file.mjs';
import { loadAnchors } from '../modules/release/signature.mjs';
import { readArtifact } from '../modules/release/statement.mjs';
import { verifyArtifact } from '../modules/release/verify.mjs';
import { SIGNATURE_FILE, readBounded } from '../modules/release/signing-io.mjs';
import { externalInput, protectedControl } from './isolated-deploy-controller-authority.mjs';
import { resolveTargetMail } from './isolated-deploy-controller-mail.mjs';
import { approvedInstallation, installationPublicFiles } from './isolated-deploy-installation.mjs';
import { ATTESTATION_SCHEMA, EXPECTED_FILE, EXPECTED_SCHEMA, attestedInventory, canonicalSha256, deploymentPayload, differences, inventory, publicFileDigests, sha256, summary,
 validExpected, validInventory, validPayload } from './deploy-expected.mjs';
import { refuse } from './errors.mjs';

// `rer deploy --expect-release DIR --anchors FILE`: the operator's step before an isolated deploy.
// Verify the signed release with the operator's anchors, read its signed deployment-build
// attestation, reproduce the attested build from the checkout, build this installation's declared
// public inputs, and write expected-deploy.json into RER_DEPLOY_CONTROL. The isolated deploy then
// uploads only those bytes. It reads no Cloudflare credentials and makes no provider request.
// The attestation's inventory covers files and migration SQL. Its signed payload digest and size
// cover the whole reference build, including the reviewed migration rewrites the ledger accepts:
// the reproduced build must produce exactly those payload bytes before anything is recorded.
const DOCUMENT = 'documents/DEPLOYMENT-BUILD.json';
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nothing = 'Nothing was built or written.';

async function outsideCheckout(checkout, path, kind) {
 if (!isAbsolute(path)) throw refuse(`Pass the ${kind} by an absolute path outside the checkout.`);
 const physical = await realpath(path).catch(() => { throw refuse(`The ${kind} ${path} does not exist. ${nothing}`); });
 const part = relative(checkout, physical);
 if (part === '' || part !== '..' && !part.startsWith('../') && !isAbsolute(part)) throw refuse(`Keep the ${kind} outside the checkout. ${nothing}`);
 return physical;
}

function validAttestation(a, subject) {
 return record(a) && a.schema === ATTESTATION_SCHEMA && a.project === subject.project && a.release === subject.version
  && record(a.source) && a.source.tag === subject.tag && a.source.tagObject === subject.tagObject
  && a.source.commit === subject.publicCommit && a.source.tree === subject.publicTree
  && record(a.inputs) && typeof a.inputs.environment === 'string' && (a.inputs.mailProvider === undefined || typeof a.inputs.mailProvider === 'string')
  && isDeepStrictEqual(a.inputs.publicFiles ?? {}, {})
  && record(a.installationInputs) && Array.isArray(a.installationInputs.publicFiles) && a.installationInputs.publicFiles.every(path => typeof path === 'string')
  && validPayload(a.payload, a.source.tag)
  && hex(a.declarationSha256) && validInventory(a.artifact)
  && a.artifact.source.sha === a.source.commit && a.artifact.source.tree === a.source.tree;
}

/** The signed release's deployment-build attestation, read from the authenticated bytes only. */
export async function signedAttestation({bundle, anchorsFile, anchorsEnvironment}) {
 let artifact, verdict;
 try {
  const anchors = await loadAnchors(readBounded(anchorsFile, 4 * 1024 ** 2), anchorsEnvironment);
  const envelope = readBounded(join(bundle, SIGNATURE_FILE), 65536);
  artifact = await readArtifact(bundle);
  verdict = await verifyArtifact(artifact, anchors, anchorsEnvironment, envelope);
 } catch (error) {
  throw refuse(`The signed release was refused (${/^[A-Z_]+$/.test(error?.code ?? '') ? error.code : 'STATEMENT_INVALID'}). ${nothing}`);
 }
 // readArtifact matched every declared document to its signed digest, and the statement covers them.
 const site = artifact.receipt.siteRelease.path, base = site.slice(0, -'/release.json'.length);
 const manifest = JSON.parse(artifact.files.get(site));
 const bytes = manifest.artifacts.some(item => item.path === DOCUMENT) ? artifact.files.get(base + '/' + DOCUMENT) : undefined;
 if (!bytes) throw refuse(`The signed release carries no deployment-build attestation (${DOCUMENT}). ${nothing}`);
 let attestation;
 try { attestation = JSON.parse(bytes); } catch { attestation = undefined; }
 if (!validAttestation(attestation, artifact.subject)) throw refuse(`The signed deployment-build attestation does not describe this signed release. ${nothing}`);
 return {attestation, attestationSha256:sha256(bytes), verdict};
}

export async function expectDeploy({checkout, controlRoot, source, options, build, out}) {
 const {control} = await protectedControl(checkout, controlRoot);
 const environment = options.environment ?? 'production';
 const anchorsEnvironment = options.anchorsEnvironment ?? 'production';
 const envFile = await externalInput(checkout, options.envFile);
 const {declaration, target} = await approvedInstallation(control, environment);
 const fileEnv = envFile ? await readDeployEnvFile(control, envFile, target.localOnlyKeys) : {};
 // Offline: the mail provider the deploy will build with when the env file selects it.
 const {mailProvider} = await resolveTargetMail({target, declaration, env:{...fileEnv}, options:{dryRun:true}});
 const publicFiles = await installationPublicFiles({checkout, control, envFile});
 const bundle = await outsideCheckout(checkout, options.expectRelease, 'signed release directory');
 const anchorsFile = await outsideCheckout(checkout, options.anchors, 'release anchors file');
 if (!(await lstat(bundle)).isDirectory()) throw refuse(`--expect-release names the signed release directory (the one holding ${SIGNATURE_FILE}). ${nothing}`);
 const {attestation, attestationSha256, verdict} = await signedAttestation({bundle, anchorsFile, anchorsEnvironment});
 if (anchorsEnvironment === 'test') out.progress(`Verified ${verdict.project} ${verdict.version} with test anchors (key ${verdict.keyId}): use this record for qualification only.\n`);
 if (source.sha !== attestation.source.commit || source.tree !== attestation.source.tree)
  throw refuse(`The checkout is not the signed release's committed source (${attestation.source.tag}, ${attestation.source.commit}). ${nothing}`);
 const undeclared = Object.keys(publicFiles).filter(path => !attestation.installationInputs.publicFiles.includes(path));
 if (undeclared.length) throw refuse(`The attestation does not declare ${undeclared.join(', ')} as an installation input. ${nothing}`);
 // The isolated controller requires the prepared declaration to be the approved deploy.json under the source project.
 if (canonicalSha256({...declaration, project:target.sourceProject}) !== attestation.declarationSha256)
  throw refuse(`The approved deploy.json differs from the signed release's deployment declaration. ${nothing}`);

 out.progress(`Reproducing the attested build of ${attestation.project} ${attestation.release} (${attestation.artifact.modules.length} modules, ${attestation.artifact.assets.length} assets)\n`);
 const reference = await build({environment:attestation.inputs.environment, mailProvider:attestation.inputs.mailProvider, publicFiles:{}});
 const reproduced = deploymentPayload(reference), drift = differences(attestedInventory(inventory(reference.artifact)), attestation.artifact);
 if (canonicalSha256(reference.declaration) !== attestation.declarationSha256) drift.push('declaration');
 if (drift.length) throw refuse(`This rer does not reproduce the signed build attested by rer ${attestation.builder?.rer?.version ?? '(unnamed)'} (${summary(drift)}). Nothing was written.`);
 if (reproduced.length !== attestation.payload.size || sha256(reproduced) !== attestation.payload.sha256)
  throw refuse(`This rer's build differs from the signed deployment payload ${attestation.payload.name} (${reproduced.length} bytes, attested ${attestation.payload.size}): its migration history rules or other build data are not the attested ones. Nothing was written.`);
 let installed = reference;
 if (Object.keys(publicFiles).length) {
  out.progress(`Building this installation's ${Object.keys(publicFiles).sort().join(' and ')}\n`);
  installed = await build({project:target.project, worker:target.worker, environment, mailProvider, publicFiles});
  if (canonicalSha256(installed.declaration) !== attestation.declarationSha256) throw refuse(`This installation's build changed the attested deployment declaration. Nothing was written.`);
  const migrations = product => ({main:'', limits:null, source:{}, modules:[], assets:[], migrations:inventory(product.artifact).migrations});
  const moved = differences(migrations(installed), migrations(reference));
  if (moved.length) throw refuse(`This installation's build changed the attested migrations or their history rules (${summary(moved)}). Nothing was written.`);
 }
 const expected = {
  schema:EXPECTED_SCHEMA,
  release:{project:verdict.project, version:verdict.version, tag:attestation.source.tag, statementSha256:verdict.statementSha256, keyId:verdict.keyId,
   anchorsEnvironment, attestationSha256, payload:{name:attestation.payload.name, sha256:attestation.payload.sha256, size:attestation.payload.size}},
  target:{project:target.project, worker:target.worker, environment},
  source:{sha:source.sha, tree:source.tree},
  publicFiles:publicFileDigests(publicFiles),
  declarationSha256:attestation.declarationSha256,
  artifact:inventory(installed.artifact),
 };
 if (!validExpected(expected)) throw refuse(`The prepared build cannot be recorded as a valid expected deploy. Nothing was written.`);
 const bytes = Buffer.from(JSON.stringify(expected, null, 1) + '\n');
 const temporary = join(control, `.${EXPECTED_FILE}.${randomUUID()}`);
 try {
  await writeFile(temporary, bytes, {mode:0o600, flag:'wx'});
  await rename(temporary, join(control, EXPECTED_FILE));
 } finally { await rm(temporary, {force:true}); }
 const changed = differences(attestation.artifact, attestedInventory(expected.artifact)).length;
 out.progress(`Expected deploy written: ${EXPECTED_FILE} (${changed} of the attested files differ by this installation's inputs)\n`);
 return {expectedDeploy:join(control, EXPECTED_FILE), sha256:sha256(bytes), release:expected.release, target:expected.target, source:expected.source,
  publicFiles:expected.publicFiles, reproduced:true, payloadReproduced:true, changedByInstallation:changed,
  migrationRewrites:expected.artifact.migrations.filter(item => item.rewrites.length).map(item => item.binding + '/' + item.name)};
}
