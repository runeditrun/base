import { rerInvocation } from '../../onboarding/rer-invocation.mjs';
import { credentialValues } from '../../onboarding/redaction.mjs';
import { humanError } from '../../cli/human-error.mjs';
import { launchRedaction } from './capture.mjs';

// A launch that stops with the dispatcher's own message (or the launcher's)
// and exit code. `event` keeps the dispatcher's JSON error event when it sent one.
export class LaunchFailure extends Error {
 constructor(exitCode, message, event) { super(message); this.exitCode = exitCode; this.event = event; }
}

export function reportLaunchFailure(failure, { json, log, result }) {
 const { exitCode } = failure;
 if (json) {
  const envelope = { version: 1, verb: 'dev' };
  const error = { ...envelope, code: 'launch_refused', message: failure.message, ...failure.event, verb: 'dev', event: 'error', ...(log ? { log } : {}), exitCode };
  for (const event of [error, { ...envelope, ...result, verb: 'dev', event: 'result', ok: false, exitCode }]) process.stdout.write(JSON.stringify(event) + '\n');
  return;
 }
 const message = humanError(failure, { retry: /Correct the cause, then run (.+) again\./.exec(failure.message)?.[1] });
 process.stderr.write([message, ...(log ? [`Launch log (private): ${log}`] : [])].join('\n') + '\n');
}

// Native errors have no dispatcher exit code, but their message is still the
// cause of this launch's failure. Redact before transporting it to followers;
// a JSON caller must receive the same cause and recovery as a terminal caller.
export async function workerFailure(error, { root, env = process.env }) {
 const redaction = launchRedaction(root, { env });
 redaction.addSecrets(credentialValues(error?.event));
 await redaction.refresh().catch(() => {});
 const exitCode = Number.isInteger(error?.exitCode) && error.exitCode > 0 && error.exitCode <= 255 ? error.exitCode : 1;
 const cause = redaction.redact(String(error?.message || error || 'The launch stopped before the app was ready.'));
 const retry = `${rerInvocation()} dev --cwd '${root.replaceAll("'", "'\\''")}'`;
 const message = `${cause}\nCorrect the cause, then run ${redaction.redact(retry)} again.`;
 const event = { version: 1, verb: 'dev', event: 'error', code: 'launch_failed', ...redaction.clean(error?.event), message, exitCode };
 return new LaunchFailure(exitCode, message, event);
}
