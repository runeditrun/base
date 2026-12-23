import { rerInvocation } from '../onboarding/rer-invocation.mjs';
// rer list [DIR] [--json]: the immediate subfolders of DIR that hold an
// OPERATIONS.json, newest change first, with what rer dev can do for each.
import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { descriptorProfile } from './checkout.mjs';
import { liveServers } from './registry.mjs';
import { checkoutPreparation } from '../cli/checkout-preparation.mjs';
import { checkoutFolders } from '../cli/checkout-folders.mjs';
import { endedRun } from '../cli/local-run.mjs';

const run = promisify(execFile);
const reasons = {
 independent: `independent project: rer runs its declared commands; zero-setup ${rerInvocation()} dev applies to first-party seeds only`,
 unreadable: 'OPERATIONS.json cannot be read',
};

async function changed(path) {
 try { const { stdout } = await run('git', ['-C', path, 'log', '-1', '--format=%ct'], { timeout: 10000 }); if (/^\d+$/.test(stdout.trim())) return Number(stdout.trim()) * 1000; } catch {}
 return (await stat(path)).mtimeMs;
}

async function entry(path, running) {
 const facts = descriptorProfile(join(path, 'OPERATIONS.json'));
 const profile = ['first-party', 'independent'].includes(facts.profile) ? facts.profile : 'unsupported';
 const result = { path, name: path.split('/').pop(), profile, launchable: profile === 'first-party' };
 if (!result.launchable) result.reason = reasons[facts.profile] ?? `OPERATIONS.json is version ${facts.version ?? '(none)'}, which rer does not run`;
 result.prepared = null;
 if (profile === 'first-party') {
  const status = await checkoutPreparation(path);
  result.prepared = status.prepared;
  if (status.reason) result.reason = status.reason;
  if (status.prepared === null) result.launchable = false;
 }
 result.url = running.get(path) ?? null;
 const ended = profile === 'first-party' && !result.url && await endedRun(path);
 if (ended) result.ended = ended;
 result.changedAt = new Date(await changed(path)).toISOString();
 return result;
}

export async function listCommand(args) {
 const json = args.includes('--json'), positional = args.filter(arg => arg !== '--json');
 if (positional.length > 1 || positional.some(arg => arg.startsWith('-'))) { process.stderr.write(`Usage: ${rerInvocation()} list [DIR] [--json]\n`); return 2; }
 let directory;
 try { directory = await realpath(resolve(positional[0] ?? '.')); } catch { process.stderr.write(`${rerInvocation()} list: ${resolve(positional[0] ?? '.')} is not a folder.\n`); return 3; }
 const running = new Map((await liveServers()).map(record => [record.checkout, record.url]));
 const folders = await checkoutFolders(directory);
 const checkouts = [];
 for (let i = 0; i < folders.length; i += 4) checkouts.push(...await Promise.all(folders.slice(i, i + 4).map(path => entry(path, running))));
 checkouts.sort((a, b) => b.changedAt.localeCompare(a.changedAt) || a.name.localeCompare(b.name));
 if (json) { process.stdout.write(JSON.stringify({ directory, checkouts }) + '\n'); return 0; }
 if (!checkouts.length) { process.stdout.write(`No checkouts with an OPERATIONS.json in ${directory}.\n`); return 0; }
 const width = Math.max(4, ...checkouts.map(item => item.name.length));
 const rows = checkouts.map(item => `${item.name.padEnd(width)}  ${item.profile.padEnd(11)}  ${(item.launchable ? 'yes' : 'no').padEnd(6)}  ${(item.prepared === null ? '-' : item.prepared ? 'yes' : 'no').padEnd(8)}  ${item.url ?? (item.launchable ? '-' : item.reason)}`);
 process.stdout.write([`${'NAME'.padEnd(width)}  ${'PROFILE'.padEnd(11)}  LAUNCH  PREPARED  URL`, ...rows, '', ...checkouts.filter(item => item.ended).map(item => `${item.name}: ${item.ended.message}`), `Launch one with: ${rerInvocation()} dev --cwd FOLDER`].join('\n') + '\n');
 return 0;
}
