import { createCustomFields } from '../../../../../modules/custom-fields/index.ts'

// The reference's adoption of the custom-fields door: one declared record type.
// A seed lists each of its own record types here, e.g. { type: 'ticket', label: 'Tickets' }.
export const PERSON = 'person'
export const peopleFields = (db: D1Database) => createCustomFields({ db, recordTypes: [{ type: PERSON, label: 'People', table: 'people' }] })
