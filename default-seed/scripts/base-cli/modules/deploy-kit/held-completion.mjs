import { randomUUID } from 'node:crypto';
import { renameSync } from 'node:fs';
import { open, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { regularBytes } from './artifact.mjs';
import { assert, hash } from './validation.mjs';

const limit = 4 * 1024 * 1024;
const encode = state => JSON.stringify(state,null,2)+'\n';

// Commit the recoverable receipt while the ordinary reader is still locked
// out. Both names and both files must be durable before asking the independent
// service to settle this exact completion. A lost answer never authorizes a
// second deployment or even a second probe of a journalled completion.
export async function completeHeld({statePath,state,receipt,save,confirm}) {
  const {held,...owner} = state;
  const {operation,binding,evidence,active:provider} = held;
  const {health} = receipt;
  assert(health?.ok === true && health.versionId === provider.versionId, 'held-health-mismatch');
  const lastMaintenance = {operation,binding,evidence,provider,receiptSha256:hash(receipt)};
  const bytes = encode({...owner,version:1,receipt,lastMaintenance});
  assert(Buffer.byteLength(bytes) <= limit, 'held-record-too-large');
  const completion = {health,sha256:hash(bytes)};
  assert(held.completion === undefined || hash(held.completion) === hash(completion), 'held-completion-mismatch');
  held.completion = completion;
  const fresh = await confirm('complete');
  await save();
  fresh();

  const staged = statePath+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(staged,bytes,{flag:'wx',mode:0o600,flush:true});
    const directory = await open(dirname(statePath),'r');
    try { await directory.sync(); } finally { await directory.close(); }
    assert((await regularBytes(statePath,limit)).toString() === encode(state) &&
      (await regularBytes(staged,limit)).toString() === bytes, 'held-completion-mismatch');
    fresh();
    const settled = await confirm('settle-completion');
    // The durable decision precedes local visibility. No asynchronous gap
    // between Stop/expiry and publication, or fallible sync after opening.
    fresh();
    settled();
    renameSync(staged,statePath);
  } catch (error) {
    await unlink(staged).catch(() => {});
    throw error;
  }
}
