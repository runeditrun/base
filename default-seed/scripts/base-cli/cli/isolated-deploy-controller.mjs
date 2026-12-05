import { lstat } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { MAX_ARTIFACT, validateArtifact } from '../modules/deploy-kit/artifact.mjs';
import { validateMigrations } from '../modules/deploy-kit/migrations.mjs';
import { ownerResources } from '../modules/deploy-kit/owner.mjs';
import { withPreparedOwnerArtifact } from '../modules/deploy-kit/owner-cli.mjs';
import { readDeployEnvFile } from '../modules/deploy-kit/env-file.mjs';
import { protectedControl, externalInput, targetAuthority, checkRecordedTarget } from './isolated-deploy-controller-authority.mjs';
import { resolveTargetMail } from './isolated-deploy-controller-mail.mjs';
import { readDeployDeclaration } from './deploy-declaration.mjs';
import { brandingFile, deployBrandFiles, readDeployBrand } from './deploy-brand.mjs';
import { ownerDeploy } from './deploy.mjs';
import { cloudflareCredentials } from './deploy-needs.mjs';
import { readDeployAnswers, answerValues } from './deploy-answers.mjs';
import { deployOwnerInput } from './deploy-owner-input.mjs';
import { deployDependencyInputs } from './deploy-signin-inputs.mjs';
import { settingKinds } from './deploy-settings.mjs';
import { refuse } from './errors.mjs';
import { shared } from './shared.mjs';

function verifyProduct(product, {declaration, sourceProject, project, worker, environment, mailProvider, source, owner, limits}) {
 const sourceDeclaration = {...declaration,project:sourceProject};
 if (!isDeepStrictEqual(product?.declaration, sourceDeclaration)) throw refuse('The prepared deployment declaration differs from the operator-approved deploy.json. Review the declaration and its binding mappings before uploading.');
 if (!isDeepStrictEqual(product.owner, owner)) throw refuse('The prepared owner bootstrap differs from the operator-approved claim path or return destination.');
 const alias = declaration.secrets?.some(item => item.binding === 'MAIL_PROVIDER');
 if (product.mailProvider !== (alias ? mailProvider : undefined)) throw refuse('The prepared provider mapping differs from the selected or inherited Worker mail provider.');
 validateArtifact(product.artifact);
 if (Buffer.byteLength(JSON.stringify(product.artifact)) > MAX_ARTIFACT) throw refuse('The prepared Worker artifact exceeds the deployment size limit.');
 // An existing receipt can require recovery during sign-in preflight. Reject malformed
 // migrations before entering any path that could settle a pending provider operation.
 const resources = ownerResources({project,worker,environment},declaration,product.artifact.migrations);
 for (const database of resources.d1) validateMigrations(database.migrations);
 if (product.artifact.source.sha !== source?.sha || product.artifact.source.tree !== source?.tree) throw refuse('The prepared artifact does not identify the intended committed source and tree.');
 if (!isDeepStrictEqual(product.artifact.limits, limits)) throw refuse('The prepared Worker limits differ from the limits approved in target.json.');
 return product.artifact;
}

const supported = new Set(['--cwd','--environment','--platform','--dry-run','--non-interactive','--owner-name','--answers','--env-file','--remove','--yes','--json']);

export async function isolatedOwnerDeploy({root,controlRoot,source,options,out,prepare,signal}) {
 const {control,source:checkout} = await protectedControl(root, controlRoot);
 const environment = options.environment ?? 'production';
 if ([...(options.supplied ?? [])].some(flag => !supported.has(flag)) || options.forwarded?.length || options.platform && options.platform !== 'workers' || options.remove && (!options.yes || options.dryRun))
  throw refuse('Isolated deploy supports Workers deployment, its offline dry run and --remove --yes for the recorded target.');
 const envFile = await externalInput(checkout, options.envFile);
 const answers = await externalInput(checkout, options.answers);
 options = {...options,envFile,answers,environment};
 const {value:declaration} = await readDeployDeclaration(control, 'deploy.json', {environment});
 const {loadInstallerSeed} = await shared('setup-manifest.mjs');
 const setupSeed = await loadInstallerSeed(control, {setup:{manifestFile:'rer-setup.json'},ownerBootstrap:true});
 const setupManifest = setupSeed.manifest;
 const claim = setupManifest.steps.find(step => step.type === 'owner-claim');
 const target = await targetAuthority(control, declaration, environment, claim);
 const {localOnlyKeys} = target;
 if (localOnlyKeys.length) await readDeployDeclaration(control, 'deploy.json', {environment,localOnlyKeys});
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
  if (dependencies.some(item => !item.optional || inputs[item.address])) throw refuse('This isolated controller supports declarative owner bootstrap without dependency link credentials. Resolve the required dependency before deploying.');
  if (declaration.turnstile && process.env.RER_BUSINESS_GRANT) throw refuse('Isolated deploy requires an operator-authorized Cloudflare Turnstile configuration. Business delegation is unavailable here.');
 }
 const {mailProvider,origin,checkMail} = await resolveTargetMail({target,declaration,env,options,signal,recordedOrigin});
 // Resolve the display name through the standard local choices without implicitly opening a paired Business.
 const ownerInput = options.remove ? undefined : await deployOwnerInput({...project, options:{...options,dryRun:true}, signal, declaration, store, answerInput, env});
 const prepared = {...target, root:control, declaration, origin, env, ownerInput, checkMail};
 if (!options.remove) {
  let brand;
  if (envFile && await lstat(envFile + '.brand.json').then(() => true, error => { if (error.code !== 'ENOENT') throw error; return false; })) {
   const path = await externalInput(checkout, envFile + '.brand.json');
   const status = await lstat(path);
   if (!status.isFile() || status.nlink !== 1 || status.uid !== process.getuid() || status.mode & 0o022) throw refuse('Use an operator-owned deployment brand file without links or other writers.');
   brand = await readDeployBrand(control, envFile);
  }
  const publicFiles = {...answerInput?.files,...await deployBrandFiles(control,brand,answerInput?.files[brandingFile])};
  if (Object.keys(publicFiles).some(path => ![brandingFile,'src/first-run.json'].includes(path))) throw refuse('Isolated brand preparation supports only declarative branding and first-run JSON.');
  const product = await prepare({project:target.project,worker:target.worker,environment,mailProvider,publicFiles});
  signal?.throwIfAborted();
  prepared.artifact = verifyProduct(product,{...target,declaration,mailProvider,source});
 }
 adapter.deploy = ownerDeploy('deploy.json', adapter, {acquireBusinessSender:false,prepared});
 try {
  return await withPreparedOwnerArtifact(prepared, () => adapter.deploy({...project,options,store,signal,answerInput,localOnlyKeys}));
 } catch (error) {
  error.message = redaction.redact(error.message);
  throw error;
 }
}
