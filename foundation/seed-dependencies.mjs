import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parse} from '../edition-authoring/vendor/yaml/index.mjs';

// Only the shared 8.2 line and Babel's affected semver 6 edges move with
// this release. A seed may already resolve above its declared range floor.
export function updateSeedDependencies(root, template) {
  const pins = template.pnpm?.overrides;
  const selectors = ['@babel/core>semver@6.3.1', '@babel/helper-compilation-targets>semver@6.3.1'];
  if (!selectors.every(key => pins?.[key] === '6.3.2')) return false;
  const file = join(root, 'package.json');
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  const lock = parse(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'));
  const changes = [];
  const vite = template.devDependencies?.vite;
  const spec = pkg.devDependencies?.vite;
  const resolved = lock.importers?.['.']?.devDependencies?.vite?.version?.split('(')[0];
  const patch = version => /^8\.2\.\d+$/.test(version) ? Number(version.split('.')[2]) : NaN;
  if (typeof spec === 'string' && patch(spec.replace(/^\^/, '')) < patch(vite) && patch(resolved) < patch(vite)
      && !Object.keys(pkg.pnpm?.overrides ?? {}).some(key => /^vite(?:@|$)/.test(key))) {
    pkg.devDependencies.vite = vite;
    changes.push(`vite@${vite}`);
  }
  const overrides = pkg.pnpm?.overrides ?? {};
  if (!Object.keys(overrides).some(key => /(?:^|>)semver(?:@|$)/.test(key))) {
    for (const key of selectors) {
      const parent = key.split('>')[0];
      const edges = Object.entries(lock.snapshots ?? {}).filter(([id]) => id.startsWith(parent + '@'))
        .map(([, value]) => value.dependencies?.semver).filter(Boolean);
      if (edges.length && edges.every(version => version === '6.3.1')) {
        overrides[key] = pins[key];
        changes.push(`${parent} → semver@${pins[key]}`);
      }
    }
  }
  if (!changes.length) return false;
  if (Object.keys(overrides).length) (pkg.pnpm ??= {}).overrides = overrides;
  writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  console.log(`Shared seed dependencies: ${changes.join(', ')}.`);
  return true;
}
