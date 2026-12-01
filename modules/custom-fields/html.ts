import { KIND_LABELS, type FieldDefinition, type FieldError, type FieldValues } from './types.ts'
import { FORM_PREFIX, TEXT_MAX } from './values.ts'

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`)
const attribute = (name: string, value: string) => ` ${name}="${escapeHtml(value)}"`

function control(field: FieldDefinition, value: string, { filter = false } = {}) {
  const name = attribute('name', FORM_PREFIX + field.key)
  const required = field.required && !filter ? ' required' : ''
  if (field.kind === 'choice') {
    const options = [`<option value="">${filter ? 'Any' : 'None'}</option>`, ...field.choices.map(choice =>
      `<option${attribute('value', choice)}${choice.toLowerCase() === value.toLowerCase() ? ' selected' : ''}>${escapeHtml(choice)}</option>`)]
    return `<select${name}${required}>${options.join('')}</select>`
  }
  const type = field.kind === 'date' ? 'date' : 'text'
  const extra = field.kind === 'number' ? ' inputmode="decimal"' : field.kind === 'text' ? ` maxlength="${TEXT_MAX}"` : ''
  return `<input${name} type="${type}"${attribute('value', value)}${extra}${required} autocomplete="off">`
}

/** Labelled inputs for a create or edit form, filled with a record's values or the
 * values just posted. Each input is named `field.<key>`, which `parse` reads. */
export function formInputs(active: FieldDefinition[], values: FieldValues | FormData | URLSearchParams | undefined, errors: FieldError[] = []) {
  const current = (key: string) => values instanceof URLSearchParams || (typeof FormData !== 'undefined' && values instanceof FormData)
    ? String(values.get(FORM_PREFIX + key) ?? '') : (values as FieldValues | undefined)?.[key] ?? ''
  return active.map(field => {
    const error = errors.find(candidate => candidate.key === field.key)
    return `<label>${escapeHtml(field.label)}${field.required ? ' (required)' : ''}${control(field, current(field.key))}</label>${error ? `<p role="alert">${escapeHtml(error.message)}</p>` : ''}`
  }).join('')
}

/** A list row's values as "Label: value · Label: value"; empty when it has none. */
export function rowSummary(active: FieldDefinition[], values: FieldValues | undefined) {
  return active.filter(field => values?.[field.key] !== undefined)
    .map(field => `<span data-field="${escapeHtml(field.key)}">${escapeHtml(field.label)}: ${escapeHtml(values![field.key])}</span>`).join(' · ')
}

/** Inputs for a list's filter form (GET), one per active field. */
export function filterInputs(active: FieldDefinition[], filters: Map<string, string>) {
  return active.map(field => `<label>${escapeHtml(field.label)}${control(field, filters.get(field.key) ?? '', { filter: true })}</label>`).join('')
}

/** The query string that keeps a list's search and filters on its download links. */
export function filterQuery(text: string, filters: Map<string, string>) {
  const params = new URLSearchParams()
  if (text.trim()) params.set('q', text.trim())
  for (const [key, value] of filters) params.set(FORM_PREFIX + key, value)
  const query = params.toString()
  return query ? `?${query}` : ''
}

export const kindLabel = (field: FieldDefinition) => field.kind === 'choice' ? `Choice: ${field.choices.join(', ')}` : KIND_LABELS[field.kind]
