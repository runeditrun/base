import { resolve } from 'node:path';
import { RerError } from './errors.mjs';
import { shellQuote } from './node-runtime-cache.mjs';
import { rerInvocation } from './shared.mjs';

// Setup has already written the local settings and may have applied some files.
// Repeating this invocation uses the same answers and Wrangler's existing ledger.
export function setupMigrationFailure(root, options, redact, { diagnostic, file }) {
 const args = ['setup', '--cwd', shellQuote(root)];
 const values = { '--answers': options.answers && resolve(root, options.answers), '--owner-email': options.ownerEmail,
  '--owner-name': options.ownerName, '--host': options.host, '--port': options.port };
 for (const flag of options.supplied) {
  if (Object.hasOwn(values, flag)) args.push(flag, shellQuote(values[flag]));
  else if (['--non-interactive', '--door', '--no-queue', '--json'].includes(flag)) args.push(flag);
 }
 const command = `${rerInvocation()} ${args.join(' ')}`;
 const name = 'Local D1 migration';
 const step = { ...diagnostic.step, name, ...(file ? { migration: file } : {}), continuation: redact(command) };
 const message = `${name} failed${file ? ` at ${file}` : ''}.\n${diagnostic.message}\nAfter correcting the cause, continue with the same settings and migration ledger:\n${command}`;
 return new RerError('local_migration_failed', redact(message), 1, { step, childExitCode: step.exitCode, signal: step.signal });
}
