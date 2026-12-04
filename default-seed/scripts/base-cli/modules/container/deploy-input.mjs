import { declarationFor } from '../../cli/deploy-declaration.mjs';
import { refuseLocalModels } from '../deploy-kit/local-only.mjs';
import { readDeployEnvFile } from '../deploy-kit/env-file.mjs';

export async function deployInputs({root, envFile, environment, adapter = {}, localOnlyKeys = adapter.localOnlyKeys}) {
 await refuseLocalModels(root);
 const {path, value:declaration} = await declarationFor(root, {...adapter, localOnlyKeys}, {environment});
 if (!envFile) throw new Error('Container deploy requires --env-file with private production settings');
 const settings = await readDeployEnvFile(root, envFile, localOnlyKeys);
 return {path, declaration, settings, encoded:Object.entries(settings).map(([key,value]) => key+'='+value).join('\n')+'\n'};
}
