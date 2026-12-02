import { resolve } from 'node:path';
import { rerInvocation } from './shared.mjs';
import { writeListing } from '../modules/release/listing.mjs';
import { previousListing } from '../modules/release/previous-listing.mjs';

export async function dispatchListing(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(`Usage: ${rerInvocation()} listing [--cwd DIR] --repo DIR --ref COMMIT --output NEW_DIR\n\nRead committed listing facts and assets without gates, signing or tags.\nWrites listing.json and its relative asset paths. --ref defaults to HEAD.`);
    return 0;
  }
  try {
    const options = {};
    for (let index = 0; index < args.length; index++) {
      const flag = args[index];
      if (!['--cwd', '--repo', '--ref', '--output'].includes(flag) || options[flag.slice(2)] !== undefined || !args[index + 1] || args[index + 1].startsWith('--')) throw Error('Invalid listing arguments');
      options[flag.slice(2)] = args[++index];
    }
    if (!options.repo || !options.output) throw Error('Listing requires --repo and --output');
    const cwd = options.cwd ?? process.cwd();
    console.log(JSON.stringify(writeListing({ ...options, repo: resolve(cwd, options.repo), output: resolve(cwd, options.output) }, previousListing), null, 2));
    return 0;
  } catch (error) { console.error(error.message); return 2; }
}
