import { businessCommand } from './invocation.mjs';
import { prepareSenderEnvFile, SenderEnvFileError } from './sender-env-file.mjs';
import { reconcile } from './errors.mjs';

export const senderCommand = () => businessCommand('call mail.sender --tool NAME --address URL --env-file FILE');

export class SenderCallError extends Error {}

// Error messages, request IDs, MCP content and metadata can all repeat the issued
// key. Only locally authored receipts and diagnostics leave this boundary.
export async function issueSender(session, args, path) {
 let destination;
 try { destination = await prepareSenderEnvFile(path); }
 catch (error) {
  throw new SenderCallError(error instanceof SenderEnvFileError ? error.message : 'Could not prepare the private sender env file. Check the destination and its permissions.');
 }
 try {
  let result;
  try { result = await session.call('mail.sender', args, { retryUnauthorized: false }); }
  catch (error) {
   const message = error.definiteRefusal ? 'Business refused the sender request. Check the Business setup and sender status.'
    : error.beforeTool ? 'Authorization failed before sender issuance. Check the Business pairing.'
    : `Business did not confirm the sender request. ${reconcile} Check sender status.`;
   throw Object.assign(new SenderCallError(message), { exitCode: error.unreachable ? 69 : 1 });
  }
  if (result?.isError) throw new SenderCallError('Business refused the sender request. Check the Business setup and sender status.');
  let bindings;
  try { bindings = await destination.install(result?.structuredContent); }
  catch { throw new SenderCallError(`The sender request returned but rer could not safely install its settings. ${reconcile} Check the private destination and sender status.`); }
  return { status: 'installed', set_secret: bindings.join(',') };
 } finally {
  try { await destination.close(); }
  catch { throw new SenderCallError('Could not finish closing the private sender destination. Do not repeat the request. Check the destination and Business sender status.'); }
 }
}
