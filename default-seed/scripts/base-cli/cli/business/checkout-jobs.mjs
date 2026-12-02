import { realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { configuration, queueEnvironment } from '../../modules/job-queue/config.mjs';
import { parse } from '../parse.mjs';
import { shared } from '../shared.mjs';
import { readRegularJson } from './files.mjs';

// A Business child can launch an older pin that knows nothing about
// RER_HOME. Scope its slot to the real checkout and keep the owner's load,
// memory and waiting policy. Ordinary machine-wide jobs keep their queue.
export async function scopeCheckoutJobs(args, env, cwd = process.cwd()) {
 const [verb] = args;
 if (!(verb === 'setup' || verb === 'preview' || verb === 'deploy' && args.includes('--dry-run'))) return;
 let options;
 try { options = parse(args, cwd); } catch { return; } // The child reports its own argument errors.
 if (options.help || options.stop || options.site || options.demo || options.platform === 'container' || options.forwarded.length) return;
 let root = options.cwd;
 for (;;) {
  try {
   const descriptor = await readRegularJson(join(root, 'OPERATIONS.json'));
   if (descriptor?.version !== 2 || !descriptor.seedContract) return;
   break;
  } catch (error) {
   if (error.code !== 'ENOENT' || options.supplied.has('--cwd') || dirname(root) === root) return;
   root = dirname(root);
  }
 }
 const config = await configuration({ env });
 const { privateDirectory } = await shared('private-files.mjs');
 const directory = await privateDirectory(await realpath(root), ['.seed', 'jobs']);
 if (env.RER_JOB_MEMBERSHIP) {
  // Older launchers accept live membership from any queue. It can only
  // substitute for admission when it holds this checkout's slot.
  let membership;
  try { membership = JSON.parse(env.RER_JOB_MEMBERSHIP); } catch {}
  if (membership?.directory !== directory) delete env.RER_JOB_MEMBERSHIP;
 }
 Object.assign(env, queueEnvironment({ ...config, slots: 1, directory }));
}
