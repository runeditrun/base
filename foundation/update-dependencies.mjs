#!/usr/bin/env node
import {execFileSync} from 'node:child_process';
import {readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {ensureProjectPnpm} from '../cli/project-pnpm.mjs';
import {git, hash, requirePhysical, toolFiles} from '../edition-authoring/files.mjs';
import {RER_PACKAGE, rerPin} from '../edition-authoring/rer-pin.mjs';
import {parse} from '../edition-authoring/vendor/yaml/index.mjs';
import {updateSeedDependencies} from './seed-dependencies.mjs';

// A historical CLI can remain in a seed whose source lock now belongs to
// the pinned package. Match the identity used by edition-authoring/lock.mjs.
function relock(env, vendored, original) {
  const packaged = 'node_modules/@runeditrun/rer/edition-authoring';
  const identity = () => JSON.parse(readFileSync('sources.lock.json', 'utf8')).toolchain.sha256;
  const expected = original && JSON.parse(original).toolchain.sha256;
  const bytes = toolFiles(packaged).map(name => name + '\0' + readFileSync(`${packaged}/${name}`, 'utf8')).join('\0');
  const cli = !vendored || hash(bytes) === expected ? `${packaged}/cli.mjs` : vendored;
  // Some earlier CLIs print the entire source inventory on each invocation.
  for (const action of ['lock', 'check']) {
    execFileSync(env.RER_NODE_BINARY, [cli, action], {env, stdio: ['ignore', 'ignore', 'inherit']});
  }
  if (expected && identity() !== expected) throw Error('The source tool changed. Reconcile the edition toolchain separately.');
  console.log(`Refreshed and checked sources.lock.json with ${cli}.`);
}

async function main() {
  const {values} = parseArgs({options: {help: {type: 'boolean'}}});
  if (values.help) return console.log('From the seed root: node /path/to/base/foundation/update-dependencies.mjs');
  const root = realpathSync(process.cwd());
  if (realpathSync(git(root, 'rev-parse', '--show-toplevel')) !== root) throw Error('Run from the seed repository root.');
  const present = name => Boolean(requirePhysical(root, name).stat);
  const {version, section} = rerPin(root);
  if (!present('pnpm-lock.yaml')) throw Error('Restore pnpm-lock.yaml before updating dependencies.');
  const edition = present('edition.json');
  if (!edition && present('sources.lock.json')) throw Error('Restore edition.json before updating dependencies.');
  const vendored = 'scripts/edition-authoring/cli.mjs';
  const localTool = edition && present(vendored) && vendored;
  if (present('pnpm-workspace.yaml') && parse(readFileSync('pnpm-workspace.yaml', 'utf8'))?.overrides) {
    throw Error('Reconcile workspace overrides with the template manually.');
  }
  const files = ['package.json', 'pnpm-lock.yaml', ...(edition ? ['rer-project.json', 'sources.lock.json'] : [])];
  if (present('base-copies.json')) {
    // This operation needs ownership only, never a refresh or its provenance checks.
    for (const copy of JSON.parse(readFileSync('base-copies.json', 'utf8')).copies) {
      if (files.some(file => Object.hasOwn(copy.files, file))) throw Error(`Reconcile recorded Base copy ${copy.path} first.`);
    }
  }
  const original = new Map(files.map(file => [file, present(file) ? readFileSync(file) : null]));
  function checkPin() {
    const importer = parse(readFileSync('pnpm-lock.yaml', 'utf8')).importers?.['.'];
    const pin = importer?.[section]?.[RER_PACKAGE];
    if (rerPin(root).version !== version || pin?.specifier !== version || pin.version.split('(')[0] !== version) {
      throw Error('The manifest and lock must keep the same exact rer pin.');
    }
  }
  checkPin();
  const revision = git(import.meta.dirname, 'rev-parse', 'HEAD');
  const template = JSON.parse(git(import.meta.dirname, 'show', `${revision}:foundation/template/package.json`));
  try {
    if (!updateSeedDependencies(root, template)) {
      console.log('No applicable shared dependency edits. Check custom ranges and overrides separately.');
      return;
    }
    const env = await ensureProjectPnpm(root, {env: {...process.env}, report: console.error});
    const pnpm = (...args) => execFileSync(env.RER_NODE_BINARY, [env.RER_PNPM_ENTRY, 'install', '--ignore-scripts', ...args],
      {env, stdio: 'inherit'});
    pnpm('--lockfile-only', '--no-frozen-lockfile');
    checkPin();
    pnpm('--frozen-lockfile');
    if (edition) relock(env, localTool, original.get('sources.lock.json'));
    console.log(`Applied shared dependencies from Base ${revision}. Kept rer ${version} and all Base copies.`);
  } catch (error) {
    for (const [file, bytes] of original) {
      if (bytes === null) rmSync(file, {force: true});
      else writeFileSync(file, bytes);
    }
    throw Error(`${error.message}\nRestored dependency and source files. Reinstall from the frozen lock before continuing.`);
  }
}

try { await main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
