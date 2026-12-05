// Runs only in the disconnected guest. Project code and its pinned site renderer
// can produce public files. The operator controller checks the entire result.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectFiles } from '../modules/deploy-kit/artifact.mjs';

const root = process.cwd();
const requireProject = createRequire(join(root, 'package.json'));
const projectModule = name => import(pathToFileURL(requireProject.resolve('@runeditrun/rer/' + name)));

let stage = 43;
try {
 const {environment = 'production'} = JSON.parse(await readFile('/work/inputs.json', 'utf8'));
 const source = {sha:process.env.RER_BUILD_SOURCE_SHA, tree:process.env.RER_BUILD_SOURCE_TREE};
 const lockSha256 = createHash('sha256').update(await readFile(join(root, 'pnpm-lock.yaml'))).digest('hex');
 const [{resolveProject, contained}, {declaredSite, buildSite}, {declarationFor}, {siteDeclaration}, {createCommands}] = await Promise.all([
  projectModule('internal/cli/project.mjs'), projectModule('internal/cli/site.mjs'),
  projectModule('internal/cli/deploy-declaration.mjs'), projectModule('internal/modules/deploy-kit/site.mjs'), projectModule('commands'),
 ]);
 const project = await resolveProject(root);
 const site = declaredSite(project);
 if (site.runtime !== undefined) process.exit(51);
 stage = 50;
 const app = await declarationFor(root, project.adapter, {verb:'deploy', site:true, environment});
 const declaration = siteDeclaration(JSON.parse(await readFile(await contained(root, site.declaration), 'utf8')));
 const store = await createCommands(await mkdtemp('/tmp/rer-site-'), {logs:[]}, {terminal:text => process.stderr.write(text)});
 let built;
 try {
  built = await buildSite(project, store, new AbortController().signal, {app});
 } finally {
  await store.closeCommands();
 }
 if (built.runtime !== undefined) process.exit(51);
 stage = 48;
 const files = (await collectFiles(built.folder)).map(({path, base64}) => ({path, content:base64}));
 process.stdout.write(JSON.stringify({source, lockSha256, project:app.value.project, environment,
  compatibilityDate:app.value.compatibilityDate, domain:declaration.domain, files}));
} catch {
 process.exit(stage);
}
