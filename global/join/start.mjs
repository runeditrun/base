import { pathToFileURL } from 'node:url';
import { keepSessionsAwake } from './awake.mjs';
import { verifiedStarter } from './verified-starter.mjs';

// A desktop helper may disappear without receiving a shutdown signal. Its IPC
// socket closes even on SIGKILL. Let the starter drain the active pass and
// release its lock before a replacement takes the same queued request.
if (process.send) {
 process.once('disconnect', () => process.kill(process.pid, 'SIGTERM'));
 process.channel.unref();
}

try {
 const { starter } = await verifiedStarter(process.argv[2], process.argv[3]);
 if (process.platform === 'darwin') keepSessionsAwake(process.argv[2]);
 await import(pathToFileURL(starter));
}
catch {
 console.error('The Business background helper could not verify its approved harness or configuration. Check the company folder and rerun join.');
 process.exitCode = 1;
}
