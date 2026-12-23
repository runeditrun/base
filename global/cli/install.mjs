import { rerInvocation } from '../../onboarding/rer-invocation.mjs';
// rer cli install: copy the running package's own bytes into an immutable
// version directory, switch `current` atomically, keep the previous version,
// prune older ones and write the launcher. Never edits shell profiles.
import { randomUUID } from 'node:crypto';
import { chmod, cp, mkdir, readdir, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { ownManifest, ownRoot, packageDigest, packageFileList } from '../package-info.mjs';
import { installRecord, launcherOwner, launcherScript, layout } from './layout.mjs';
import { pathAdvice } from './path-link.mjs';
import { terminalHelp } from '../../modules/operator-auth/terminal-guidance.mjs';
import { runningDoor } from '../../cli/door.mjs';
import { channelOf } from './status.mjs';

async function readLink(path) { try { return await readlink(path); } catch (error) { if (['ENOENT', 'EINVAL'].includes(error.code)) return undefined; throw error; } }

// Files read-only (immutable by intent); directories stay removable for pruning.
async function freeze(root) {
 for (const path of await packageFileList(root)) await chmod(join(root, path), path.endsWith('global/rer.mjs') || path === 'bin/rer.mjs' ? 0o555 : 0o444);
}

async function copyVersion(paths, name) {
 const staging = join(paths.versions, `.staging-${randomUUID()}`);
 await mkdir(paths.versions, { recursive: true });
 try {
  await cp(ownRoot, staging, { recursive: true });
  await freeze(staging);
  await rename(staging, join(paths.versions, name));
 } finally { await rm(staging, { recursive: true, force: true }); }
}

async function switchCurrent(paths, name) {
 const temporary = `${paths.current}.${randomUUID()}`;
 await symlink(join('versions', name), temporary);
 await rename(temporary, paths.current);
}

async function writeLauncher(paths) {
 await mkdir(paths.bin, { recursive: true });
 const temporary = `${paths.launcher}.${randomUUID()}`;
 await writeFile(temporary, launcherScript(paths.data), { mode: 0o755 });
 await rename(temporary, paths.launcher);
}

// The absolute launcher works immediately, without editing shell files.
async function closing(paths) {
 const notices = await pathAdvice(paths, process.env, { includeShellStep: false });
 if (process.env.RER_INSTALL_NO_NEXT) return notices ? notices + '\n' : '';
 const advice = await pathAdvice(paths);
 const terminal = !advice && ['zsh', 'bash'].includes(basename(process.env.SHELL ?? '')) ? 'Open a new Terminal window, then `rer` works by name.\n' : '';
 const launcher = rerInvocation({ installedBin: paths.launcher }), recovery = terminalHelp.replace('~/.local/bin/rer', () => launcher);
 return `Run a downloaded JavaScript tool with the installed runtime: ${launcher} run --script ./tool.mjs [ARGS...]\nNext, start an app: ${launcher} dev <owner>/<repo>\n${recovery}\n${advice ? advice + '\n' : terminal}`;
}

const versionName = digest => `${ownManifest().version}-${digest.slice(0, 8)}`;
export const ownVersionName = async () => versionName(await packageDigest(ownRoot));

/** `inUse` names a version directory that something here still runs from. */
export async function install({ quiet = false, paths = layout(), inUse } = {}) {
 const manifest = ownManifest(), digest = await packageDigest(ownRoot), name = versionName(digest);
 const channel = (process.env.RER_INSTALL_CHANNEL ?? (await channelOf(paths)).channel) === 'script' ? 'script' : 'npx';
 const launcher = await launcherOwner(paths.launcher);
 if (launcher.state === 'foreign') {
  const command = `${rerInvocation()} cli install`;
  process.stderr.write(`${command}: ${paths.launcher} already exists and was not written by ${command} (it may be the unrelated npm package "rer"). Nothing was changed. Remove or rename it, then run the install again.\n`);
  return 4;
 }
 const record = await installRecord(paths), current = await readLink(paths.current);
 const script = launcherScript(paths.data);
 let present = false;
 try { present = await packageDigest(join(paths.versions, name)) === digest; } catch (error) { if (error.code !== 'ENOENT') throw error; }
 if (present && current === join('versions', name) && launcher.text === script && record?.channel === channel) {
  const launcherNotice = paths.bin === paths.defaultBin ? '' : `${paths.launcher} runs it.\n`;
  if (!quiet) process.stdout.write(`rer ${manifest.version} is already current (${join(paths.versions, name)}). Nothing changed.\n${launcherNotice}${await closing(paths)}`);
  return 0;
 }
 if (!present) { await rm(join(paths.versions, name), { recursive: true, force: true }); await copyVersion(paths, name); }
 const previousName = current?.startsWith('versions/') && current !== join('versions', name) ? current.slice('versions/'.length) : record?.previous;
 if (current !== join('versions', name)) await switchCurrent(paths, name);
 // A running front door keeps running from its own version: never prune it.
 const door = await runningDoor().catch(() => undefined);
 const doorVersion = door?.versionDir && resolve(door.versionDir, '..') === await realpath(paths.versions).catch(() => resolve(paths.versions)) ? basename(door.versionDir) : undefined;
 const keep = new Set([name, previousName, doorVersion, inUse].filter(Boolean));
 for (const entry of await readdir(paths.versions)) if (!keep.has(entry) && !entry.startsWith('.staging-')) await rm(join(paths.versions, entry), { recursive: true, force: true });
 await writeFile(paths.record, JSON.stringify({ channel, links: record?.links ?? [], previous: previousName && keep.has(previousName) ? previousName : null }, null, 2) + '\n', { mode: 0o644 });
 if (launcher.text !== script) await writeLauncher(paths);
 if (!quiet) process.stdout.write(`Installed rer ${manifest.version} in ${join(paths.versions, name)}.\n${paths.launcher} runs it.${previousName ? ` The previous version (${previousName}) is kept.` : ''}\n${await closing(paths)}`);
 return 0;
}
