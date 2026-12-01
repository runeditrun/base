-- Custom fields (source: modules/custom-fields/schema/0001_custom_fields.sql): the owner's own fields on the record types a seed declares.
-- Two new tables and one delete trigger: no existing row is read, moved or changed.
-- `scope` keeps one customer's fields and values apart in a seed whose database
-- holds several (a workspace or account id); a single-business seed leaves it ''.
CREATE TABLE cf_fields (
  id TEXT PRIMARY KEY NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  record_type TEXT NOT NULL,
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('text', 'choice', 'date', 'number')),
  choices TEXT NOT NULL DEFAULT '[]',
  required INTEGER NOT NULL DEFAULT 0 CHECK (required IN (0, 1)),
  position INTEGER NOT NULL,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  UNIQUE (scope, record_type, field_key)
);
-- A value belongs to one record of one declared type. Fields are archived, never
-- deleted, so no value is lost when a field leaves the form.
CREATE TABLE cf_values (
  scope TEXT NOT NULL DEFAULT '',
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  field_id TEXT NOT NULL REFERENCES cf_fields(id),
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (scope, record_type, record_id, field_id)
);
CREATE INDEX cf_values_field ON cf_values(field_id, value);
-- The reference's one record type: a person's values leave with the person, by
-- every delete path (erasure, an import's undo, a seed's own delete).
CREATE TRIGGER cf_values_person_deleted AFTER DELETE ON people BEGIN
  DELETE FROM cf_values WHERE scope = '' AND record_type = 'person' AND record_id = OLD.id;
END;
