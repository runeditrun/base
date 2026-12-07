// A Cloudflare lease from `rer business run` lasts at most 15 minutes; a large seed's D1 migrations can take longer.
// For a plain `rer deploy` only, business run passes a private folder and the lease's server expiry. A deploy run by
// rer's own controller that has confirmed at least one migration in this run stops at the next safe boundary (before
// the next migration's claim, or after the last one and before publishing) once less than the reserve remains, records
// its ledger-confirmed progress in that folder and exits with `renewalExitCode`. business run checks the record, cleans
// up the old lease, exchanges a fresh one under the same grant and runs the same deploy again; that deploy refuses
// to touch another account, Worker or commit. Nothing else is ever replayed.
export const renewalVariables = { folder: 'RER_CREDENTIAL_RENEWAL', expiry: 'RER_CREDENTIAL_EXPIRES_AT' };
export const renewalExitCode = 75;
// Five minutes covers the publish, readiness wait, owner claim and mail settings that follow the migrations.
export const renewalReserveMs = 300_000;
export const stopRecord = 'stop.json', resumeRecord = 'resume.json';
