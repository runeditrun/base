-- Company stops (source: modules/company-stops/schema/0001_company_stops.sql).
-- People who said "do not write to me", to this tool or elsewhere. Only adds: one table, one index. Safe to run again
-- and to renumber. Rows are added and never removed: `place` is the order this tool heard them in, `mark` the one-way
-- SHA-256 of the address. Erasing a person empties `email` and the words; the mark keeps them from being written to.
-- A row without `at` is no stop: that person was erased and never said one, so a later stop is kept without their address.
-- `told` names the mail relay that took this stop, with `refused:` before it when that relay cannot use the address.
-- The yes a person gives later stays in the tool's own records.
CREATE TABLE IF NOT EXISTS rer_stops (
  place INTEGER PRIMARY KEY,
  mark TEXT NOT NULL CHECK(length(mark)=64),
  email TEXT,
  at TEXT,
  said_to TEXT NOT NULL,
  told TEXT
);
CREATE INDEX IF NOT EXISTS rer_stops_mark ON rer_stops(mark, at);
