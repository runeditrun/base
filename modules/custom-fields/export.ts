import type { FieldDefinition, FieldValues } from './types.ts'

// A spreadsheet runs a cell that starts like a formula; a number is left alone.
const FORMULA = /^[=+\-@\t\r]/
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/
const cell = (value: string) => {
  const safe = FORMULA.test(value) && !PLAIN_NUMBER.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** RFC 4180 CSV with CRLF line ends and a byte-order mark, so spreadsheets read UTF-8. */
export const toCsv = (rows: readonly (readonly string[])[]) => `\ufeff${rows.map(row => row.map(cell).join(',')).join('\r\n')}\r\n`

/** Column headings for the active fields: their labels, as people named them. */
export const csvHeader = (active: FieldDefinition[]) => active.map(field => field.label)

/** One record's cells, in the same order as `csvHeader`; empty where it has no value. */
export const csvCells = (active: FieldDefinition[], values: FieldValues | undefined) => active.map(field => values?.[field.key] ?? '')

/** One record's values for a JSON download, keyed by field key; a number as a JSON
 * number when that keeps every digit as typed, else as its text. */
export function jsonValues(active: FieldDefinition[], values: FieldValues | undefined): Record<string, string | number | null> {
  return Object.fromEntries(active.map(field => {
    const value = values?.[field.key]
    return [field.key, value === undefined ? null : field.kind === 'number' && String(Number(value)) === value ? Number(value) : value]
  }))
}

/** What each JSON key means, for the download's `fields` header. */
export const jsonFields = (active: FieldDefinition[]) => active.map(({ key, label, kind, choices, required }) => ({ key, label, kind, ...(kind === 'choice' ? { choices } : {}), required }))
