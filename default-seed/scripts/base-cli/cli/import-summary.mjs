import { rerInvocation } from './shared.mjs';
import { hostedInstall } from './export-summary.mjs';
import { sealedRowsLine } from '../modules/portability/installation-seals.mjs';
// Only declared safe replacement values and aggregate counts reach the terminal.
export function importSummary(details = {}) {
 const { input, tables, target = 'local', objects, captureLog, nextCommand = `${rerInvocation()} setup` } = details;
 if (typeof input !== 'string' || !Array.isArray(tables)) return undefined;
 const rows = tables.reduce((sum, table) => sum + (Number.isSafeInteger(table?.count) ? table.count : 0), 0);
 return [
  `Restored ${target === 'local' ? 'the local copy' : hostedInstall(details.environment)} from ${input}: ${count(tables.length, 'table')}, ${count(rows, 'row')}${Number.isSafeInteger(objects) ? `, ${count(objects, 'file')}` : ''}.`,
  erasedSummary(details),
  stopsSummary(details),
  importNotices(details),
  !details.recoveryWarning && staffSummary(details),
  captureLog && `Full output: ${captureLog}`,
  !details.recoveryWarning && `Next: ${nextCommand}${target === 'local' ? `, then ${rerInvocation()} dev to open the restored app` : ''}.`,
 ].filter(Boolean).join('\n');
}
// Who was erased after the backup is known only to a later one.
function erasedSummary({ leftOut, laterArchive, exportedAt }) {
 if (leftOut) {
  const records = leftOut.tables.reduce((sum, table) => sum + table.records, 0);
  return [`Left out ${count(records, 'record')}${leftOut.files ? ` and ${count(leftOut.files, 'file')}` : ''} of people erased after this backup was made${records ? ` (${byTable(leftOut.tables)})` : ''}.${leftOut.anonymous ? ` ${count(leftOut.anonymous, 'record')} came back without the erased details, as the later backup has them.` : ''}`,
   leftOut.changed && `Somebody was erased in a way that names no record. These had lost details since, so they came back as the later backup has them: ${byTable(leftOut.changed)}. Ordinary edits can be among them.`,
   leftOut.unsure && `These are gone from the later backup and held details that may name an erased person, so they stayed out: ${byTable(leftOut.unsure)}. Ordinary deletions can be among them; look in the later backup's installation if one is missed.`].filter(Boolean).join('\n');
 }
 if (!laterArchive && typeof exportedAt === 'string') return `This backup is from ${exportedAt.slice(0, 16).replace('T', ' ')} UTC. Later erasures, restrictions and withdrawals can be missing. Keep the copy isolated until a person verifies these against the stopped original and its audit history. If anything is missing, use the latest verified backup alone in a fresh destination.`;
}
const byTable = tables => tables.map(table => `${table.name} ${table.records.toLocaleString('en-US')}`).join(', ');
// Who may be written to is the later backup's to say; what did not come over is a person's to enter.
function stopsSummary({ laterStops }) {
 if (!laterStops) return undefined;
 return [laterStops.carried && `Stops, consents and agent permissions came over as the later backup has them: ${byTable(laterStops.carried)}.`,
  laterStops.notCarried && `Not carried over, though the later backup differs on who may be written to: ${byTable(laterStops.notCarried)}. Check these before writing to anyone.`].filter(Boolean).join('\n');
}
// Sign-in never travels: say who needs a new invite, and where.
function staffSummary({ tables, heldStaff, removedStaff = 0 }) {
 if (Number.isSafeInteger(heldStaff) && heldStaff > 0) {
  const needed = heldStaff - removedStaff, before = removedStaff ? `${count(removedStaff, 'team member')} who had already been removed ${removedStaff === 1 ? 'stays' : 'stay'} removed.` : '';
  return [needed > 0 && `Only the owner can sign in now. ${count(needed, 'team member')} restored without sign-in: each needs a new invite. Sign in as the owner, open the members page and press Re-invite; accepting it signs them in with the same role and records.`, before].filter(Boolean).join(' ');
 }
 if (!tables.some(table => table?.name === 'oa_operators')) return 'Sign-in identities are not in this archive: invite each team member again from the members page.';
}
const count = (value, noun) => `${value.toLocaleString('en-US')} ${noun}${value === 1 ? '' : 's'}`;

function importSafetySummary({safetyChanges}={}) {
 if(!safetyChanges?.length)return undefined;
 return safetyChanges.map(({table,column,value,rows})=>
  `${rows.toLocaleString('en-US')} ${table} imported with ${column}=${JSON.stringify(value)}`
 ).join('\n');
}
// Row-safety replacements and restored ciphertext from another installation-key era.
export function importNotices(details={}) {
 return [details.recoveryWarning,importSafetySummary(details),sealedRowsLine(details.installationKeyReopen,rerInvocation(),details.installationKeyInventoryUnknown)].filter(Boolean).join('\n') || undefined;
}
