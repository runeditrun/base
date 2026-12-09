import { join, resolve } from 'node:path';
import { rerInvocation, shared } from './shared.mjs';
import { shellQuote } from './node-runtime-cache.mjs';

// Each rer setup keeps its own capture, named by when it started (UTC) and its
// process: a repeated setup never replaces the output of the attempt before it.
export function setupAttemptLog(started = new Date()) {
 return `setup-${started.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${process.pid}.log`;
}

// The stage of the seed's own steps, from the step label the adapter announced.
const adapterStages = { secrets: 'settings', build: 'build', migrate: 'migrate', start: 'start', owner: 'owner', signIn: 'sign-in' };
export async function adapterStage(step) {
 const { labels } = await shared('adapter-labels.mjs');
 const name = Object.keys(adapterStages).find(key => step === labels[key] || String(step ?? '').startsWith(`${labels[key]} `));
 return name ? adapterStages[name] : 'app';
}

// A failed setup names its stage and cause in one line, keeps that failure in
// this attempt's own log (opened here when setup stopped before its capture
// began), and gives the exact command that repeats it from the same folder.
export async function retainSetupFailure(failure, { stage, store, root, capture, logName, argv }) {
 const { checkoutPath } = await shared('step-failure.mjs');
 const redact = store?.redact ?? (text => text);
 const cause = String(failure.message).split('\n').map(line => line.trim()).find(Boolean) ?? failure.code;
 let path = store?.logPath, kept = true;
 try {
  if (store) store.report(`${failure.code}: ${redact(failure.message)}\nSetup stopped at stage ${stage}.`, { logOnly: true });
  else {
   const { privateDirectory, openPrivateLog } = await shared('private-files.mjs');
   path = join(await privateDirectory(root, capture), logName);
   const log = await openPrivateLog(path);
   log.write(`${failure.code}: ${failure.message}\nSetup stopped at stage ${stage}.\n`);
   await log.close();
  }
 } catch { kept = false; }
 const lines = redact([
  `Setup stopped at stage ${stage}: ${cause}`,
  kept ? `This attempt's output: ${checkoutPath(root, path)} (each setup attempt keeps its own setup-*.log there).` : 'This attempt\'s output could not be written to its private log.',
  `Once the cause is fixed, resume with the same answers (setup repeats safely and keeps what finished): ${resumeCommand(argv, root)}`,
 ].join('\n'));
 failure.message += `\n${lines}`;
 if (failure.humanMessage) failure.humanMessage += `\n${lines}`;
 failure.setupAttempt = lines;
 return failure;
}

// The same arguments from the same folder: rer resolves --cwd from there, and its
// own invocation is relative to it. A relative --answers is read from the checkout,
// not the folder, so it is printed as the absolute path it names: a path outside the
// checkout is refused as written, and the command then works from any folder.
function resumeCommand(argv, root) {
 const word = value => /^[A-Za-z0-9_./:@%+=,-]+$/.test(value) ? value : shellQuote(value);
 const args = [...argv], answers = args.indexOf('--answers');
 if (answers >= 0 && args[answers + 1] !== undefined) args[answers + 1] = resolve(root, args[answers + 1]);
 return `cd ${word(process.cwd())} && ${rerInvocation()} ${args.map(word).join(' ')}`;
}
