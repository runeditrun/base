import { lstat } from 'node:fs/promises';
import { externalInput, targetAuthority } from './isolated-deploy-controller-authority.mjs';
import { readDeployDeclaration } from './deploy-declaration.mjs';
import { brandingFile, deployBrandFiles, readDeployBrand } from './deploy-brand.mjs';
import { readDeployEnvFile } from '../modules/deploy-kit/env-file.mjs';
import { refuse } from './errors.mjs';
import { shared } from './shared.mjs';

// One installation as its control directory approves it. Isolated deploy and its expected-deploy
// preparation both read it here, so they build with the same declaration, target and inputs.
// `settings` holds the values of the private settings file envFile (an absolute path externalInput checked).
export async function approvedInstallation(control, environment, envFile) {
 const {value:declaration} = await readDeployDeclaration(control, 'deploy.json', {environment});
 const {loadInstallerSeed} = await shared('setup-manifest.mjs');
 const setupSeed = await loadInstallerSeed(control, {setup:{manifestFile:'rer-setup.json'},ownerBootstrap:true});
 const claim = setupSeed.manifest.steps.find(step => step.type === 'owner-claim');
 let settings = {};
 const target = await targetAuthority(control, declaration, environment, claim, async keys => settings = envFile ? await readDeployEnvFile(control, envFile, keys) : {});
 if (target.localOnlyKeys.length) await readDeployDeclaration(control, 'deploy.json', {environment,localOnlyKeys:target.localOnlyKeys});
 return {declaration, setupSeed, claim, target, settings};
}

// The public build inputs the isolated prepare receives: answers files, then the env file's brand companion.
export async function installationPublicFiles({checkout, control, envFile, answerFiles}) {
 let brand;
 if (envFile && await lstat(envFile + '.brand.json').then(() => true, error => { if (error.code !== 'ENOENT') throw error; return false; })) {
  const path = await externalInput(checkout, envFile + '.brand.json');
  const status = await lstat(path);
  if (!status.isFile() || status.nlink !== 1 || status.uid !== process.getuid() || status.mode & 0o022) throw refuse('Use an operator-owned deployment brand file without links or other writers.');
  brand = await readDeployBrand(control, envFile);
 }
 const publicFiles = {...answerFiles,...await deployBrandFiles(control,brand,answerFiles?.[brandingFile])};
 if (Object.keys(publicFiles).some(path => ![brandingFile,'src/first-run.json'].includes(path))) throw refuse('Isolated brand preparation supports only declarative branding and first-run JSON.');
 return publicFiles;
}
