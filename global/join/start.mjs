import { pathToFileURL } from 'node:url';
import { verifiedStarter } from './verified-starter.mjs';

try {
 const { starter } = await verifiedStarter(process.argv[2], process.argv[3]);
 await import(pathToFileURL(starter));
}
catch {
 console.error('The Business background helper could not verify its approved harness or configuration. Check the company folder and rerun join.');
 process.exitCode = 1;
}
