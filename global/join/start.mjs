import { lstat, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { harnessPath, verifyHarness, verifyPack } from './harness.mjs';

async function start(file, revision) {
 const info = await lstat(file);
 if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077)) throw Error('The Business starter configuration must be private.');
 const folder = dirname(dirname(dirname(file)));
 const harness = harnessPath(folder);
 const config = JSON.parse(await readFile(file, 'utf8'));
 if (file !== join(folder, '.rer-home', 'business', 'starter.json') || config.folder !== folder || config.harness !== harness) {
  throw Error('The Business starter configuration must point inside its company folder.');
 }
 const starter = await verifyHarness(harness, revision);
 await verifyPack(folder, harness);
 await import(pathToFileURL(starter));
}

try { await start(process.argv[2], process.argv[3]); }
catch {
 console.error('The Business background helper could not verify its approved harness or configuration. Check the company folder and rerun join.');
 process.exitCode = 1;
}
