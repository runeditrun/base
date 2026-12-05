import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localPath } from '../modules/deploy-kit/validation.mjs';

// Build-side implementation of the ownerDeploy factory. Its caller gets no
// deployment receipt or token. Only a completed preparation can be handed off.
let prepared;
export function ownerDeploy(defaultPath, lifecycle) {
 const build = async context => {
  if (prepared) throw Error('An isolated deploy hook may prepare only one product.');
  const selected = context.adapter.deploy === build ? context.declarationPath ?? defaultPath : defaultPath;
  const declaration = JSON.parse(await readFile(join(context.root, localPath(selected)), 'utf8'));
  const binding = declaration.secrets?.find(item => item.binding === 'MAIL_PROVIDER');
  const mailProvider = binding ? process.env[binding.environment] : undefined;
  try { await lifecycle.run(context.root, {}, context.store, () => {}, context.signal, {verb:'build'}); }
  catch { throw Object.assign(new Error('Isolated lifecycle build failed.'), {isolatedBuildFailed:true}); }
  prepared = { declaration, mailProvider };
  return prepared;
 };
 return Object.assign(build, { declaration: defaultPath, managesHostedOwner: true });
}
export function preparedProduct(result) {
 if (!prepared || result !== prepared) throw Error('Isolated deploy needs a hook that returns its ownerDeploy preparation. Move self-upload into the trusted controller.');
 return prepared;
}
