#!/usr/bin/env node
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {ensureProjectPnpm} from '../cli/project-pnpm.mjs';
import {options, readCopyRecord, refreshCopies} from '../edition-authoring/base-copies.mjs';
import {git, requirePhysical} from '../edition-authoring/files.mjs';
import {RER_PACKAGE, rerPin, resolveRelease} from '../edition-authoring/rer-pin.mjs';
import {updateSeedDependencies} from './seed-dependencies.mjs';

const usage = 'From the seed root: node /path/to/base/foundation/pin-move.mjs --to VERSION [--copy PATH]... [--edition-migration ID]...';
// A seed locks its sources with its vendored authoring CLI, or with the one in its installed rer package.
const vendoredLock = 'scripts/edition-authoring/cli.mjs';
const packagedLock = 'node_modules/@runeditrun/rer/edition-authoring/cli.mjs';
const door = 'modules/agent-door';
const inside = (path, prefix) => path === prefix || path.startsWith(prefix + '/');

function lockSources(root, env, copies, lock) {
  // Older seed lock tools enumerate the Git index. Show them just the
  // refreshed paths in a temporary index, leaving the user's staging intact.
  const scratch = mkdtempSync(join(tmpdir(), 'rer-pin-move-'));
  try {
    const index = git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
    const temporary = join(scratch, 'index');
    copyFileSync(index, temporary);
    const lockEnv = {...env, GIT_INDEX_FILE: temporary};
    execFileSync('git', ['--literal-pathspecs', 'add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'],
      {cwd: root, env: lockEnv, input: copies.join('\0') + '\0'});
    execFileSync(env.RER_NODE_BINARY, [lock, 'lock'], {cwd: root, env: lockEnv, stdio: ['ignore', 'ignore', 'inherit']});
    console.log('Refreshed sources.lock.json. Stage the changed source files and lock together before running the seed’s source check.');
  } finally { rmSync(scratch, {recursive: true, force: true}); }
}

async function main(args) {
  const {values} = parseArgs({args, options: {
    to: {type: 'string'},
    copy: {type: 'string', multiple: true},
    'edition-migration': {type: 'string', multiple: true},
    help: {type: 'boolean'},
  }});
  if (values.help) return console.log(usage);
  if (!values.to) throw Error(usage);
  const root = realpathSync(process.cwd());
  if (realpathSync(git(root, 'rev-parse', '--show-toplevel')) !== root) throw Error('Run from the seed repository root.');
  if (!requirePhysical(root, 'pnpm-lock.yaml').stat) throw Error('The seed needs pnpm-lock.yaml before moving its rer pin.');
  const lock = requirePhysical(root, vendoredLock).stat ? vendoredLock : packagedLock;
  const {version, section} = rerPin(root);
  const base = resolve(import.meta.dirname, '..');
  const revision = resolveRelease(ref => git(base, 'rev-parse', '--verify', `${ref}^{commit}`), values.to);
  const {copies} = readCopyRecord(root);
  const doorCopies = copies.filter(copy => inside(copy.originPath, door) || Object.keys(copy.files).some(
    file => inside(copy.originPath + file.slice(copy.path.length), door)));
  if (!doorCopies.length) throw Error('No agent-door copy in base-copies.json. Record the seed’s Base door before moving its pin.');
  const selection = [...new Set([...doorCopies.map(copy => copy.path), ...(values.copy ?? [])])];
  const refresh = options(['--base', base, '--ref', revision, ...selection.flatMap(path => ['--copy', path]),
    ...(values['edition-migration'] ?? []).flatMap(id => ['--edition-migration', id])], 1);
  const env = await ensureProjectPnpm(root, {env: {...process.env}, report: console.error});
  const result = refreshCopies(root, refresh, {beforeWrite(writes) {
    for (const file of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
      if (writes.has(file)) throw Error(`Move the rer pin separately from refreshing the recorded copy at ${file}.`);
    }
    const template = 'foundation/template/package.json';
    if (git(base, 'ls-tree', revision, '--', template)) {
      updateSeedDependencies(root, JSON.parse(git(base, 'show', `${revision}:${template}`)));
    }
    const save = section === 'devDependencies' ? '--save-dev' : '--save-prod';
    execFileSync(env.RER_NODE_BINARY, [env.RER_PNPM_ENTRY, 'add', save, '--save-exact', '--lockfile-only', '--ignore-scripts',
      `${RER_PACKAGE}@${values.to}`], {cwd: root, env, stdio: 'inherit'});
    if (rerPin(root).version !== values.to) throw Error('pnpm did not write the requested exact rer pin.');
  }});
  console.log(`rer pin ${version} → ${values.to} (Base ${revision})`);
  console.log(`Refreshed ${result.copies.map(copy => copy.path).join(', ')}.`);
  for (const {id, guide, edit} of result.editionMigrations) console.log(`Migration owed (${id}, ${guide}): ${edit}`);
  for (const {path, note} of result.adapted.filter(copy => copy.conflict)) console.log(`Review adaptation ${path}: ${note}`);
  for (const {path, dependency} of result.withheld) console.log(`Review withheld Base source ${path} (dependency ${dependency}).`);
  if (!result.editionMigrations.length) console.log('This refresh crossed no declared edition migrations.');
  console.log('Tests owed: install from the frozen pnpm lockfile, run the seed’s typecheck and agent-door tests, and rehearse any owed migration on restored data.');
  console.log(`If seed edits follow, run node ${lock} lock again after the last edit.`);
  // The packaged lock tool is the new pin's: install it from the lockfile just written.
  if (lock === packagedLock) execFileSync(env.RER_NODE_BINARY, [env.RER_PNPM_ENTRY, 'install', '--frozen-lockfile', '--ignore-scripts'],
    {cwd: root, env, stdio: 'inherit'});
  lockSources(root, env, result.copies.map(copy => copy.path), lock);
}

try { await main(process.argv.slice(2)); }
catch (error) {
  console.error(error.message);
  if (/no files were refreshed/i.test(error.message)) {
    console.error('After resolving the refusal, repeat the pin-move command with any additional --copy and --edition-migration flags named above.');
  }
  process.exitCode = 1;
}
