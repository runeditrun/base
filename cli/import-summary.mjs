import { rerInvocation } from './shared.mjs';
// Only declared safe replacement values and aggregate counts reach the terminal.
export function importSummary(details = {}) {
 const { input, tables, target = 'local', objects, captureLog, nextCommand = `${rerInvocation()} setup` } = details;
 if (typeof input !== 'string' || !Array.isArray(tables)) return undefined;
 const rows = tables.reduce((sum, table) => sum + (Number.isSafeInteger(table?.count) ? table.count : 0), 0);
 return [
  `Restored ${target === 'local' ? 'the local copy' : 'the hosted install'} from ${input}: ${count(tables.length, 'table')}, ${count(rows, 'row')}${Number.isSafeInteger(objects) ? `, ${count(objects, 'file')}` : ''}.`,
  importSafetySummary(details),
  staffSummary(details),
  captureLog && `Full output: ${captureLog}`,
  `Next: ${nextCommand}${target === 'local' ? `, then ${rerInvocation()} dev to open the restored app` : ''}.`,
 ].filter(Boolean).join('\n');
}
// Sign-in never travels: say who needs a new invite, and where.
function staffSummary({ tables, heldStaff }) {
 if (Number.isSafeInteger(heldStaff) && heldStaff > 0) return `${count(heldStaff, 'team member')} restored without sign-in: each needs a new invite. Sign in as the owner, open the members page and press Re-invite; accepting it signs them in with the same role and records.`;
 if (!tables.some(table => table?.name === 'oa_operators')) return 'Sign-in identities are not in this archive: invite each team member again from the members page.';
}
const count = (value, noun) => `${value.toLocaleString('en-US')} ${noun}${value === 1 ? '' : 's'}`;

export function importSafetySummary({safetyChanges}={}) {
 if(!safetyChanges?.length)return undefined;
 return safetyChanges.map(({table,column,value,rows})=>
  `${rows.toLocaleString('en-US')} ${table} imported with ${column}=${JSON.stringify(value)}`
 ).join('\n');
}
