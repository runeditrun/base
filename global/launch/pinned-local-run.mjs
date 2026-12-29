// Only the restart instruction comes from the launcher. Keep the pin's own
// lifetime policy, run records and mail note.
const pinned = await import(new URL(import.meta.url).searchParams.get('pinned'));
export const { beginRun, forgetEndedRun, mailNote, quietLimit } = pinned;
export { lifetimeNote } from '../../cli/local-run.mjs';
