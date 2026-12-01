// Prints the @runeditrun/rer version rer update would install (the settled one)
// on one line. The update notice runs this as a child process so that it can
// kill it at its time budget.
import { packageMetadata, settledVersion } from './registry.mjs';

const version = settledVersion(await packageMetadata());
if (version) process.stdout.write(version + '\n');
