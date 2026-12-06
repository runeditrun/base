import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { MAX_ARTIFACT, validateArtifact } from '../modules/deploy-kit/artifact.mjs';
import { validateMigrations } from '../modules/deploy-kit/migrations.mjs';
import { ownerResources } from '../modules/deploy-kit/owner.mjs';
import { withPreparedOwnerArtifact } from '../modules/deploy-kit/owner-cli.mjs';
import { readDeployEnvFile } from '../modules/deploy-kit/env-file.mjs';
import { protectedControl, externalInput, checkRecordedTarget } from './isolated-deploy-controller-authority.mjs';
import { resolveTargetMail } from './isolated-deploy-controller-mail.mjs';
import { approvedInstallation, installationPublicFiles } from './isolated-deploy-installation.mjs';
import { checkExpectedProduct, checkExpectedPublicFiles, checkExpectedTarget, readExpectedDeploy } from './deploy-expected.mjs';
import { ownerDeploy } from './deploy.mjs';
import { cloudflareCredentials } from './deploy-needs.mjs';
import { readDeployAnswers, answerValues } from './deploy-answers.mjs';
import { deployOwnerInput } from './deploy-owner-input.mjs';
import { deployDependencyInputs } from './deploy-signin-inputs.mjs';
import { settingKinds } from './deploy-settings.mjs';
import { refuse } from './errors.mjs';
import { unavailable } from './isolated-deploy-controller-authority.mjs';
import { shared } from './shared.mjs';

const canonicalRoute = /^\/(?:[A-Za-z0-9_~-]+(?:\/[A-Za-z0-9_~-]+)*)?$/;

function verifyProduct(product, {declaration, sourceProject, project, worker, environment, mailProvider, source, owner, limits, expected, control}) {
 const sourceDeclaration = {...declaration,project:sourceProject};
 if (!isDeepStrictEqual(product?.declaration, sourceDeclaration)) throw refuse('The prepared deployment declaration differs from the operator-approved deploy.json. Review the declaration and its binding mappings before uploading.');
 if (!isDeepStrictEqual(product.owner, owner)) {
  const built = product.owner, approve = [built?.path, built?.returnTo].every(value => typeof value === 'string' && canonicalRoute.test(value));
  throw refuse('The prepared owner bootstrap differs from the operator-approved claim path or return destination.' + (approve
   ? ` This checkout claims its owner at ${built.path} and returns to ${built.returnTo}. To approve that, set "ownerPath": "${built.path}" and "returnTo": "${built.returnTo}" in ${join(control, 'target.json')} and rerun.` : ''));
 }
 const alias = declaration.secrets?.some(item => item.binding === 'MAIL_PROVIDER');
 if (product.mailProvider !== (alias ? mailProvider : undefined)) throw refuse('The prepared provider mapping differs from the selected or inherited Worker mail provider.');
 validateArtifact(product.artifact);
 if (Buffer.byteLength(JSON.stringify(product.artifact)) > MAX_ARTIFACT) throw refuse('The prepared Worker artifact exceeds the deployment size limit.');
 // An existing receipt can require recovery during sign-in preflight. Reject malformed
 // migrations before entering any path that could settle a pending provider operation.
 const resources = ownerResources({project,worker,environment},declaration,product.artifact.migrations);
 for (const database of resources.d1) validateMigrations(database.migrations);
 if (product.artifact.source.sha !== source?.sha || product.artifact.source.tree !== source?.tree) throw refuse('The prepared artifact does not identify the intended committed source and tree.');
 if (!isDeepStrictEqual(product.artifact.limits, limits)) {
  const built = product.artifact.limits;
  throw refuse(`The prepared Worker limits differ from the limits approved in target.json. To approve this checkout's limits, ${built === undefined ? 'remove "limits" from' : `set "limits": ${JSON.stringify(built)} in`} ${join(control, 'target.json')} and rerun.`);
 }
 if (expected) checkExpectedProduct(product, expected);
 return product.artifact;
}

const supported = new Set(['--cwd','--environment','--platform','--dry-run','--non-interactive','--owner-name','--answers','--env-file','--remove','--yes','--json']);

export async function isolatedOwnerDeploy({root,controlRoot,source,options,out,prepare,signal,requireExpected=false}) {
 const {control,source:checkout} = await protectedControl(root, controlRoot);
 const environment = options.environment ?? 'production';
 if ([...(options.supplied ?? [])].some(flag => !supported.has(flag)) || options.forwarded?.length || options.platform && options.platform !== 'workers' || options.remove && (!options.yes || options.dryRun))
  throw refuse('Isolated deploy supports Workers deployment, its offline dry run and --remove --yes for the recorded target.');
 const envFile = await externalInput(checkout, options.envFile);
 const answers = await externalInput(checkout, options.answers);
 options = {...options,envFile,answers,environment};
 // Removal uploads nothing. Every other run reads the operator's expected deploy before any provider request.
 const expected = options.remove ? undefined : await readExpectedDeploy(control, {required:requireExpected});
 const {declaration,setupSeed,claim,target} = await approvedInstallation(control, environment);
 const setupManifest = setupSeed.manifest;
 const {localOnlyKeys} = target;
 if (expected) checkExpectedTarget(expected, {target, environment, source});
 const env = Object.fromEntries(cloudflareCredentials.filter(key => process.env[key] !== undefined).map(key => [key,process.env[key]]));
 const fileEnv = envFile ? await readDeployEnvFile(control,envFile,localOnlyKeys) : {};
 Object.assign(env,fileEnv);
 const recordedOrigin = await checkRecordedTarget(control,target,env,Boolean(options.dryRun));
 const adapter = {product:setupManifest.title, ownerBootstrap:true, input:{names:{email:claim.emailField,name:'displayName'}}, hooks:{owner:target.owner},
  mailOffSignIn:target.mailOffSignIn, localOnlyKeys, deployDeclaration:'deploy.json'};
 const project = {root:control,adapter,setupSeed,setupManifest};
 const answerInput = answers ? await readDeployAnswers(project,options,env) : undefined;
 const {createRedaction} = await shared('redaction.mjs');
 const redaction = createRedaction();
 redaction.addSecrets([...(await settingKinds({declaration,setupManifest})).privateValues(env), ...Object.values(fileEnv), ...(answerInput ? answerValues(answerInput) : [])]);
 const store = {addSecrets:values => redaction.addSecrets(values),report:(line,metadata) => {
  if (!metadata?.logOnly) out.progress(redaction.redact(line) + '\n');
 }};
 out.progress(`Worker: ${target.worker} (${target.project}, environment ${environment})\n`);
 if (!options.remove) {
  const dependencies = setupManifest.dependencies ?? [];
  const inputs = await deployDependencyInputs(project,answerInput,declaration,env);
  if (dependencies.some(item => !item.optional || inputs[item.address])) throw unavailable('This isolated controller supports declarative owner bootstrap without dependency link credentials. Resolve the required dependency before deploying.');
  if (declaration.turnstile && process.env.RER_BUSINESS_GRANT) throw refuse('Isolated deploy requires an operator-authorized Cloudflare Turnstile configuration. Business delegation is unavailable here.');
 }
 const {mailProvider,origin,checkMail} = await resolveTargetMail({target,declaration,env,options,signal,recordedOrigin});
 // Resolve the display name through the standard local choices without implicitly opening a paired Business.
 const ownerInput = options.remove ? undefined : await deployOwnerInput({...project, options:{...options,dryRun:true}, signal, declaration, store, answerInput, env});
 const prepared = {...target, root:control, declaration, origin, env, ownerInput, checkMail};
 if (!options.remove) {
  const publicFiles = await installationPublicFiles({checkout, control, envFile, answerFiles:answerInput?.files});
  if (expected) checkExpectedPublicFiles(expected, publicFiles);
  const product = await prepare({project:target.project,worker:target.worker,environment,mailProvider,publicFiles});
  signal?.throwIfAborted();
  prepared.artifact = verifyProduct(product,{...target,declaration,mailProvider,source,expected,control});
 }
 adapter.deploy = ownerDeploy('deploy.json', adapter, {acquireBusinessSender:false,prepared});
 try {
  return await withPreparedOwnerArtifact(prepared, () => adapter.deploy({...project,options,store,signal,answerInput,localOnlyKeys}));
 } catch (error) {
  error.message = redaction.redact(error.message);
  throw error;
 }
}
