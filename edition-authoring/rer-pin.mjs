import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {requirePhysical} from './files.mjs';

export const RER_PACKAGE = '@runeditrun/rer';

export function releaseTag(version) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw Error('Use an exact rer release version (X.Y.Z).');
  return `rer-v${version}`;
}

export function rerPin(root) {
  requirePhysical(root, 'package.json');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const sections = ['devDependencies', 'dependencies'].filter(section => Object.hasOwn(pkg[section] ?? {}, RER_PACKAGE));
  if (sections.length !== 1) throw Error(`Declare one exact ${RER_PACKAGE} pin in package.json.`);
  const [section] = sections;
  const version = pkg[section][RER_PACKAGE];
  releaseTag(version);
  return {section, version};
}

export function resolveRelease(git, version) {
  const tag = releaseTag(version);
  let revision;
  try { revision = git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`); } catch {}
  if (!/^[0-9a-f]{40}$/.test(revision ?? '')) throw Error(`Base release tag ${tag} is unavailable. Fetch that tag in the Base checkout and retry.`);
  return revision;
}
