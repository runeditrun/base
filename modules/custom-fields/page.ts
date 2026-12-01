import { addChoice, defineField, listFields, setArchived, type Store } from './definitions.ts'
import { escapeHtml, kindLabel } from './html.ts'
import { FIELD_KINDS, FieldDefinitionError, KIND_LABELS, type FieldDefinition, type FieldKind } from './types.ts'

/** Who is asking, as the seed's own sign-in decided: `canDefine` for the owner
 * (or whichever role the seed lets shape its records). */
export interface PageAccess { actor: string; canDefine: boolean }
/** The seed's page shell: wraps the body in its frame, headers and CSP. */
export type Respond = (page: { title: string; body: string; status: number }) => Response | Promise<Response>

const noStore = { 'cache-control': 'no-store' }
const seeOther = (location: string) => new Response(null, { status: 303, headers: { ...noStore, location } })
const button = (action: string, id: string, label: string) =>
  `<form method="post"><input type="hidden" name="action" value="${action}"><input type="hidden" name="id" value="${escapeHtml(id)}"><button>${label}</button></form>`

function fieldItem(field: FieldDefinition, canDefine: boolean) {
  const choice = canDefine && field.kind === 'choice' && !field.archived
    ? `<form method="post"><input type="hidden" name="action" value="choice"><input type="hidden" name="id" value="${escapeHtml(field.id)}"><label>New choice for ${escapeHtml(field.label)}<input name="choice" required maxlength="60" autocomplete="off"></label><button>Add choice</button></form>` : ''
  return `<li><strong>${escapeHtml(field.label)}</strong> · ${escapeHtml(kindLabel(field))}${field.required ? ' · required' : ''}${field.archived ? ' · archived' : ''} · key <code>${escapeHtml(field.key)}</code>`
    + `${choice}${canDefine ? button(field.archived ? 'restore' : 'archive', field.id, `${field.archived ? 'Restore' : 'Archive'} ${escapeHtml(field.label)}`) : ''}</li>`
}

function body(store: Store, fields: FieldDefinition[], notice: string, canDefine: boolean, posted?: FormData) {
  const sections = store.recordTypes.map(type => {
    const list = fields.filter(field => field.recordType === type.type)
    return `<h2>${escapeHtml(type.label)}</h2>${list.length ? `<ul>${list.map(field => fieldItem(field, canDefine)).join('')}</ul>` : '<p>No fields yet.</p>'}`
  }).join('')
  const value = (name: string) => escapeHtml(String(posted?.get(name) ?? ''))
  const types = store.recordTypes.map(type => `<option value="${escapeHtml(type.type)}"${posted?.get('recordType') === type.type ? ' selected' : ''}>${escapeHtml(type.label)}</option>`).join('')
  const kinds = FIELD_KINDS.map(kind => `<option value="${kind}"${posted?.get('kind') === kind ? ' selected' : ''}>${KIND_LABELS[kind]}</option>`).join('')
  const add = canDefine ? `<h2>Add a field</h2><form method="post"><input type="hidden" name="action" value="define">`
    + `<label>Record type<select name="recordType">${types}</select></label>`
    + `<label>Label<input name="label" required maxlength="60" autocomplete="off" value="${value('label')}"></label>`
    + `<label>Kind<select name="kind">${kinds}</select></label>`
    + `<label>Choices, one per line (choice fields only)<textarea name="choices" rows="4">${value('choices')}</textarea></label>`
    + `<label><input type="checkbox" name="required" value="1"${posted?.get('required') ? ' checked' : ''}> Required on new records</label>`
    + '<button>Add field</button></form>' : '<p>Only the owner can add or archive fields.</p>'
  return `<h1>Fields</h1><p>Your own fields on each kind of record. They appear on its form and list rows, in its search and filters, in its CSV and JSON downloads, and in the installation archive. Archiving a field hides it everywhere and keeps its values; restoring brings them back.</p>${notice}${sections}${add}`
}

const notices: Record<string, string> = { define: 'Field added.', archive: 'Field archived. Its values are kept.', restore: 'Field restored.', choice: 'Choice added.' }

/** GET and POST of the definitions page. The seed routes its path here after its own
 * sign-in check; this refuses cross-site posts and edits by anyone without `canDefine`. */
export async function definitionsPage(store: Store, request: Request, access: PageAccess, respond: Respond): Promise<Response> {
  const url = new URL(request.url)
  const render = async (notice: string, status = 200, posted?: FormData) =>
    respond({ title: 'Fields', body: body(store, await listFields(store), notice, access.canDefine, posted), status })
  if (request.method === 'GET' || request.method === 'HEAD') {
    const done = notices[url.searchParams.get('done') ?? '']
    return render(done ? `<p role="status">${done}</p>` : '')
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { ...noStore, allow: 'GET, HEAD, POST' } })
  if (request.headers.get('origin') !== url.origin || request.headers.get('sec-fetch-site') === 'cross-site') return new Response('Cross-site request refused', { status: 403, headers: noStore })
  if (!access.canDefine) return render('<p role="alert">Only the owner can add or archive fields.</p>', 403)
  const form = await request.formData().catch(() => null)
  if (!form) return render('<p role="alert">That form could not be read.</p>', 400)
  const action = String(form.get('action') ?? ''), id = String(form.get('id') ?? '')
  try {
    if (action === 'define') {
      const kind = String(form.get('kind') ?? '') as FieldKind
      const choices = kind === 'choice' ? String(form.get('choices') ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean) : []
      await defineField(store, { recordType: String(form.get('recordType') ?? ''), label: String(form.get('label') ?? ''), kind, choices, required: form.get('required') === '1' }, access.actor)
    } else if (action === 'archive' || action === 'restore') await setArchived(store, id, action === 'archive')
    else if (action === 'choice') await addChoice(store, id, form.get('choice'))
    else return render('<p role="alert">Unknown action.</p>', 400)
  } catch (error) {
    if (error instanceof FieldDefinitionError) return render(`<p role="alert">${escapeHtml(error.message)}</p>`, 400, action === 'define' ? form : undefined)
    throw error
  }
  return seeOther(`${url.pathname}?done=${action}`)
}
