import { erasePersonAgentArtifacts } from '../../../agent-door/erasure'
import { createErasure, defineErasure, toD1Sql } from '../../../../../modules/erasure/index.mjs'
import { createPortability } from '../../../../../modules/portability/index.mjs'
import { portabilityPolicy } from '../../platform/portability-policy.mjs'

/** The reference declaration a seed copies: every table holding the person, the
 * file bytes, the audit references, and the seed's own extra statements. */
export const personErasure = defineErasure({
  entity: 'person',
  root: { table: 'people' },
  edges: [
    { table: 'person_notes', from: 'people', on: { person_id: 'id' } },
    { table: 'person_files', from: 'people', on: { person_id: 'id' }, blob: { bucket: 'FILES', keyColumn: 'storage_key' } },
    { table: 'person_erasure_redactions', from: 'people', on: { person_id: 'id' } },
    // The person's custom field values (modules/custom-fields).
    { table: 'cf_values', from: 'people', where: "scope='' AND record_type='person' AND record_id=?", params: ['id'] },
  ],
  audit: [
    { table: 'audit_events', column: 'entity_id', of: 'people', where: "entity_type='person'", clear: { details: '{}' } },
    { table: 'audit_events', column: 'entity_id', of: 'person_notes', where: "entity_type='note'", clear: { details: '{}' } },
    { table: 'audit_events', column: 'entity_id', of: 'person_files', where: "entity_type='file'", clear: { details: '{}' } },
  ],
  // Historical development mail is addressed to the person.
  async statements({ db, subject }) {
    const person = await db.prepare('SELECT email FROM people WHERE id=?').bind(subject.id).first<{ email: string }>()
    return person ? [db.prepare("DELETE FROM rer_mail_development_outbox WHERE EXISTS(SELECT 1 FROM json_each(json_extract(message,'$.to')) WHERE lower(value)=lower(?))").bind(person.email)] : []
  },
})

export async function peopleErasure(db: D1Database, files: R2Bucket, secret?: string) {
  const portability = await createPortability({ db, buckets: { FILES: files }, policy: portabilityPolicy })
  return createErasure({ db, buckets: { FILES: files }, portability, declarations: [secret ? defineErasure({ ...personErasure, async beforeStatements({ subject, operation }) {
    if (!operation) throw new Error('erasure_operation_required')
    return erasePersonAgentArtifacts(db, secret, { id: String(subject.id) }, { erasure_id: operation.id, at: operation.at })
  } }) : personErasure] })
}

/** Portability's redaction checkpoint, as import-kit statements. The batch that
 * rewrites or retires import custody carries it, so `rer import --journal LATER`
 * restores an archive older than the erasure without the person, even one with no
 * native row of theirs. `transfers` also drops in-flight export copies, for a batch that
 * does not already carry the erasure's native statements. */
export async function custodyCheckpoint(db: D1Database, files: R2Bucket, transfers: boolean) {
  const portability = await createPortability({ db, buckets: { FILES: files }, policy: portabilityPolicy })
  return [...transfers ? await portability.invalidateTransfersStatements() : [], ...await portability.redactionStatements()].map(toD1Sql)
}
