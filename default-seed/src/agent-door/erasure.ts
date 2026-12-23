import { agentErasureStatements, type AgentArtifactMap } from '../../../modules/agent-door/index.ts'
import { stopAddress } from '../../../modules/company-stops/index.ts'
import { createPortability } from '../../../modules/portability/index.mjs'
import { portabilityPolicy } from '../core/platform/portability-policy.mjs'

// The seed declares every table and column. ?1 holds native identifiers plus
// bounded text selectors, never caller SQL. JSON numbers and keys are metadata,
// not mentions. Source IDs and recorded names can be only one character long.
const sourceId = "CASE WHEN subject.type='object' THEN json_extract(subject.value,'$.sourceUserId') END"
const recordedName = "CASE WHEN subject.type='object' THEN json_extract(subject.value,'$.name') END"
const textValue = `CASE WHEN subject.type='text' THEN CAST(subject.value AS TEXT) ELSE coalesce((${sourceId}),(${recordedName})) END`
const strictTokenCharacter = "'[A-Za-z0-9_@.+/:-]'"
const separatorTokenCharacter = "'[A-Za-z0-9_@.+-]'"
const minimumSeparatorLength = 8
const tokenCharacter = `CASE WHEN length((${textValue}))<${minimumSeparatorLength} AND instr((${textValue}),'@')=0 THEN ${strictTokenCharacter} ELSE ${separatorTokenCharacter} END`
// Short identifiers preserve URI/version tokens; longer IDs and emails can
// occur in path segments. A period delimits a sentence when its outward
// neighbor is not an identifier character. Recorded names also delimit at
// colons. Non-ASCII letters continue names; Unicode punctuation does not.
const boundary = (position: string, outward: number) => {
  const char = `substr(text,${position},1)`, next = `substr(text,(${position})+(${outward}),1)`
  return `(${char} NOT GLOB token OR (${char}='.' AND ${next} NOT GLOB token) OR (named AND ${char}=':'))
    AND NOT (named AND coalesce(unicode(${char}),0)>127 AND ${char} NOT GLOB '[\u00a0\u2000-\u206f\u2e00-\u2e7f\u3000-\u303f]')`
}
// Search decoded string values, never JSON keys or numbers. Seed recursion
// only with literal hits and carry selector facts through subsequent hits.
// A bounded occurrence can follow an embedded one in the same string.
const textMention = (column: string) => `EXISTS(
  WITH RECURSIVE hits(text,source,pos,token,named) AS (
    SELECT content.value,(${textValue}),instr(content.value,(${textValue})),(${tokenCharacter}),(${recordedName}) IS NOT NULL
    FROM json_tree(CASE WHEN json_valid(${column}) THEN ${column} ELSE json_quote(${column}) END) content
    WHERE content.type='text' AND instr(content.value,(${textValue}))>0
    UNION ALL
    SELECT text,source,pos+instr(substr(text,pos+1),source),token,named FROM hits
    WHERE pos>0 AND instr(substr(text,pos+1),source)>0
  )
  SELECT 1 FROM hits WHERE pos>0
    AND ${boundary('pos-1', -1)}
    AND ${boundary('pos+length(source)', 1)}
)`
const named = (table: string, columns: string[]) => 'EXISTS(SELECT 1 FROM json_each(?1) subject WHERE ' + columns.map(name => {
  const column = table + '.' + name
  return "((subject.type='text' OR subject.type='object') AND (CAST(" + column + " AS TEXT)=(" + sourceId + ') OR ' + textMention(column) + '))'
}).join(' OR ') + ')'
// Stored JSON spells a value as it is or as json_quote escapes it, unless its
// writer used \u or \/. A row with none of these cannot name the person, and is
// answered by a plain search before any JSON is parsed.
const needles = `SELECT ${textValue} FROM json_each(?1) subject UNION SELECT substr(json_quote((${textValue})),2,length(json_quote((${textValue})))-2) FROM json_each(?1) subject UNION SELECT '\\u' UNION SELECT '\\/'`
const mentions = (table: string, columns: string[]) => `${table}.rowid IN (WITH needle(value) AS MATERIALIZED (${needles})
  SELECT rowid FROM ${table} WHERE CASE WHEN EXISTS(SELECT 1 FROM needle WHERE ${columns.map(column => `instr(${table}.${column},needle.value)>0`).join(' OR ')}) THEN ${named(table, columns)} END)`
const calls = mentions('agent_door_calls', ['key', 'outcome']), reviews = mentions('agent_door_reviews', ['saved', 'marked_by']), audits = mentions('agent_door_audit', ['row', 'evidence'])
// Walk the complete saved JSON, including businessAuthority.subject. The
// approval tombstone removes this binding along with the original arguments.
const approvals = mentions('agent_door_approvals', ['saved', 'approvals', 'result'])
// The audit is the longest table and no index can search it, so the decisions
// about the person are found once and every selection takes them as ?2.
const related = "SELECT decision_id FROM agent_door_calls WHERE " + calls + " UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_approvals WHERE " + approvals + " UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_reviews WHERE " + reviews + " UNION SELECT id FROM agent_door_audit WHERE " + audits + " UNION SELECT json_extract(details,'$.operationId') FROM audit_events WHERE (entity_type='person' AND entity_id IN (SELECT value FROM json_each(?1))) OR (entity_type='note' AND entity_id IN (SELECT id FROM person_notes WHERE person_id IN (SELECT value FROM json_each(?1))))"
const decisions = 'SELECT value FROM json_each(?2)'
const match = (sql: string) => ({ sql, params: ['values', 'decisions'] })
export const personAgentArtifacts: AgentArtifactMap = { decisions: { sql: related, params: ['values'] }, artifacts: [
  { table: 'agent_door_retired_refs', columns: ['digest','marker'], unrelated: 'Value-free suppression digests and erasure markers preserve retirement across restore.' },
  { table: 'agent_door_relay', columns: ['sequence','decision_id','business'], unrelated: 'Value-free decision ids and installation Business id only; projections are computed from the erasure-aware audit.' },
  { table: 'agent_door_access_revocations', columns: ['issuer','origin','business','installation_id','token_id','token_exp'], unrelated: 'Retirements identify a signed token and its installation. They contain no person identifiers.' },
  { table: 'agent_door_state', columns: ['id','envelope','local_document','local_revision','local_paused','decision_lock','decision_until'], unrelated: 'Installation policy and admission leases; customer subjects are not policy principals.' },
  { table: 'agent_door_agents', columns: ['id','name','specialist','sponsor','sponsor_name','revoked','window','requests','tombstone'], unrelated: 'Non-person agent identities and native operator sponsors; customer subjects are not operators.' },
  { table: 'agent_door_calls', columns: ['agent','key','digest','decision_id','created_at','state','outcome','expires_at'], match: match('decision_id IN (' + decisions + ')') },
  { table: 'agent_door_audit', columns: ['sequence','id','at','agent','classes','row','evidence'], match: match(`id IN (${decisions}) OR json_extract(row,'$.decision_id') IN (${decisions}) OR json_extract(row,'$.replay_of') IN (${decisions})`) },
  { table: 'agent_door_approvals', columns: ['id','state','saved','approvals','result','version'], match: match('json_extract(saved,\'$.decision_id\') IN (' + decisions + ') OR ' + approvals) },
  { table: 'agent_door_reviews', columns: ['id','state','saved','marked_by','marked_at','version'], match: match('json_extract(saved,\'$.decision_id\') IN (' + decisions + ') OR ' + reviews) },
  { table: 'agent_door_events', columns: ['sequence','id','uri','event'], match: match(mentions('agent_door_events', ['uri','event']) + ' OR json_extract(event,\'$.decision_id\') IN (' + decisions + ')') },
  { table: 'agent_door_usage', columns: ['decision_id','at','seed','specialist','agent','classes'], match: match('decision_id IN (' + decisions + ')') },
  { table: 'agent_door_replay_aliases', columns: ['agent','alias','call_id','tombstone'], unrelated: 'Installation-private, value-free replay aliases; excluded from archives and exports.' },
  { table: 'agent_door_installer_grants', columns: ['id','token_hash','request_jti','kid','agent','agent_name','job','scopes','sponsor','issued_at','expires_at','revoked_at','revoked_by','revoked_person'], unrelated: 'Installer agent grants and native operator sponsors; customer subjects are not operators. Excluded from archives and exports.' },
  { table: 'agent_door_standing_approvals', columns: ['id','business','installation','owner','native_owner','surface','rule','classes','granted_at','granted_by_approval','revoked_at','revoked_by'], unrelated: 'The owner’s lasting yes to a kind of customer send, and its take-back. It names no customer. It travels in archives and exports.' },
] }

const archives = (db: D1Database) => createPortability({ db, buckets: {}, policy: { ...portabilityPolicy, buckets: {} } })
/** No archive made before this is restored here by itself (modules/agent-door/ADOPTING.md, "Keep ended access out of restores"). */
export const archiveCheckpoint = async (db: D1Database) => await (await archives(db)).checkpointStatements()

export async function erasePersonAgentArtifacts(db: D1Database, secret: string, subject: { id: string }, tombstone: { erasure_id: string; at: string }) {
  const person = await db.prepare('SELECT id,name,email,details FROM people WHERE id=?').bind(subject.id).first<{ id: string; name: string; email: string; details: string }>()
  if (!person) return []
  // people.name is the native record's name field. Keep it separate from exact
  // identifiers so a short name cannot select a peer by a substring or number.
  const sourceUserId = JSON.parse(person.details).sourceUserId
  // The calls about stops (modules/company-stops) hold the address in its one spelling.
  const address = stopAddress(person.email)
  const values = [person.id, person.email, ...(address && address !== person.email ? [address] : []), ...(person.name.length ? [{ name: person.name }] : []), ...(typeof sourceUserId === 'string' && sourceUserId.length ? [{ sourceUserId }] : [])]
  return agentErasureStatements({ db, secret, map: personAgentArtifacts, subject: { values: JSON.stringify(values) }, tombstone,
    checkpoint: async () => await (await archives(db)).redactionStatements() })
}
