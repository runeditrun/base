import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { shared } from '../../cli/shared.mjs';
import { exactVersion, packageName } from '../../cli/package-mode.mjs';
import { execFileSync } from 'node:child_process';
import { realpathSync, existsSync, lstatSync, mkdirSync } from 'node:fs';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { testSummary } from './test-summary.mjs';

function run(repo, args, input) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, { GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_GRAFT_FILE: '/dev/null' });
  try {
    return execFileSync('git', ['--no-replace-objects', '-c', 'core.useReplaceRefs=false', '-c', 'core.hooksPath=/dev/null', '-C', repo, ...args],
      { env, input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 128 * 1024 * 1024 });
  } catch { throw Error('Git source operation failed'); }
}

export function git(repo, ...args) { return run(repo, args); }

// A release reads every committed file several times (hashes, placeholder
// marks, the publication tree). One git process per read cost a seed of ~1,500
// files 15 minutes to hours on a loaded machine, so the locally present blobs
// are read once, in batches of at most 64 MiB, and served from memory.
const BATCH_BYTES = 64 * 1024 * 1024;
function presentBlobs(repo, oids) {
  const blobs = new Map();
  if (!oids.length) return blobs;
  const sizes = run(repo, ['cat-file', '--batch-check'], oids.join('\n') + '\n').toString().trim().split('\n').map(line => line.split(' '));
  let chunk = [], total = 0;
  const flush = () => {
    if (!chunk.length) return;
    const output = run(repo, ['cat-file', '--batch'], chunk.join('\n') + '\n');
    for (let at = 0; at < output.length;) {
      const end = output.indexOf(10, at), [oid, type, size] = output.subarray(at, end).toString().split(' ');
      if (type !== 'blob' || !/^\d+$/.test(size)) throw Error('Git source operation failed');
      blobs.set(oid, output.subarray(end + 1, end + 1 + Number(size)));
      at = end + 2 + Number(size);
    }
    chunk = []; total = 0;
  };
  for (const [oid, type, size] of sizes) {
    if (type !== 'blob') continue;
    if (chunk.length && total + Number(size) > BATCH_BYTES) flush();
    chunk.push(oid); total += Number(size);
  }
  flush();
  return blobs;
}

export function committedSource(repo, ref, { hydrateFrom } = {}) {
  repo = realpathSync(repo);
  const commit = git(repo, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).toString().trim();
  const tree = git(repo, 'rev-parse', `${commit}^{tree}`).toString().trim();
  const records = git(repo, 'ls-tree', '-r', '-z', commit).toString().split('\0').filter(Boolean);
  const entries = new Map(records.map(record => {
    const separator = record.indexOf('\t');
    const header = record.slice(0, separator), path = record.slice(separator + 1);
    const [mode, type, oid] = header.split(' ');
    if (!path || path.split('/').some(part => ['', '.', '..', '.git'].includes(part)) || path.includes('\\')) throw Error('Unsafe Git tree path');
    return [path, { mode, type, oid }];
  }));
  const ordinary = entry => entry?.type === 'blob' && ['100644', '100755'].includes(entry.mode);
  let blobs;
  const bytes = path => {
    const entry = entries.get(path);
    if (!ordinary(entry)) throw Error('Release input must be a committed ordinary file');
    blobs ??= presentBlobs(repo, [...new Set([...entries.values()].filter(ordinary).map(item => item.oid))]);
    if (!blobs.has(entry.oid)) {
      if (!hydrateFrom) throw Error('Git source operation failed');
      git(repo, 'fetch', '--no-tags', hydrateFrom, entry.oid);
      blobs.set(entry.oid, git(repo, 'cat-file', 'blob', entry.oid));
    }
    return Buffer.from(blobs.get(entry.oid));
  };
  const seed = JSON.parse(bytes('seed.json'));
  const release = entries.has('RELEASE.json') ? JSON.parse(bytes('RELEASE.json')) : {};
  // Read this object alone: show/log may inspect unavailable parents in a
  // shallow partial clone, even when only the timestamp was requested.
  const committedAt = /^committer .* (\d+) [+-]\d{4}$/m.exec(git(repo, 'cat-file', 'commit', commit).toString())?.[1];
  if (!committedAt) throw Error('Invalid Git commit timestamp');
  const timestamp = new Date(Number(committedAt) * 1000).toISOString();
  return { repo, commit, tree, entries, bytes, seed, release, timestamp, tag: `v${seed.version}` };
}

export function inspectSource(repo, ref) {
  if (git(repo, 'status', '--porcelain', '--untracked-files=all').length) throw Error('Release requires a clean source checkout');
  const source = committedSource(repo, ref), { seed, release } = source;
  const pkg = JSON.parse(source.bytes('package.json'));
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(seed.version) ||
      pkg.version !== seed.version || release.version !== seed.version || !pkg.scripts?.verify) throw Error('Seed, package and release versions must agree, and verify must exist');
  if (Object.hasOwn(release, 'rer')) {
    const pin = pkg.devDependencies?.[packageName];
    if (typeof pin !== 'string' || !exactVersion.test(pin) || Object.hasOwn(pkg.dependencies ?? {}, packageName) || release.rer !== pin)
      throw Error(`RELEASE.json.rer must match a single exact ${packageName} pin in package.json devDependencies`);
  }
  return source;
}

export function newOutput(repo, output) {
  output = resolve(output);
  for (let ancestor = output; ; ancestor = dirname(ancestor)) {
    if (existsSync(ancestor) && lstatSync(ancestor).isSymbolicLink()) throw Error('Output cannot traverse symlinks');
    if (ancestor === dirname(ancestor)) break;
  }
  if (existsSync(output)) throw Error('Output must be a new directory');
  const rel = relative(repo, output);
  if (!rel || (!isAbsolute(rel) && !rel.startsWith('..' + '/'))) throw Error('Output must be outside the source checkout');
  mkdirSync(output, { recursive: true });
  return output;
}

// Child output is redacted by the command store before it is kept. A failing
// step's receipt carries the last 40 lines of it, at most 8 KB; a passing step
// carries only its exit status and numeric test summaries.
const TAIL_LINES = 40, TAIL_BYTES = 8192;
function failureTail(logs) {
  const lines = stripVTControlCharacters(logs.join('\n')).split('\n');
  while (lines.length && lines.at(-1).trim() === '') lines.pop();
  const bytes = Buffer.from(lines.slice(-TAIL_LINES).join('\n'));
  return bytes.subarray(Math.max(0, bytes.length - TAIL_BYTES)).toString('utf8').replace(/^\uFFFD+/, '');
}

// A dependency install runs code the seed did not write, so it gets the
// shared credential-free environment; the seed's own verify keeps the caller's.
export async function command(command, args, cwd, { dependencies = false } = {}) {
 const {createCommands}=await shared('commands.mjs');
 const inherited=dependencies?(await shared('dependency-environment.mjs')).dependencyEnvironment():process.env;
 const directory=await mkdtemp(resolve(tmpdir(),'rer-release-'));
 const state={logs:[]};
 const store=await createCommands(directory,state,{terminal:()=>{},queue:{verb:'release'}});
 const summary=testSummary(),env={...inherited,FORCE_COLOR:'0'};delete env.NODE_TEST_CONTEXT;
 try {
  await store.run('Release verification',command,args,{cwd,env,onChild:child=>child.stdout.on('data',bytes=>summary.write(bytes))});
  return {status:'PASS',exitCode:0,...summary.finish()};
 }catch(error){return {status:'FAIL',exitCode:error.childExitCode??null,...summary.finish(),output:failureTail(state.logs)};}
 finally{await store.closeCommands();await rm(directory,{recursive:true,force:true});}
}
