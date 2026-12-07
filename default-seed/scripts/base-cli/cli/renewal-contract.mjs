// Reserve time for the last migration readback and the publish/owner steps. The
// Business still enforces each returned deadline and the wrapper owns cleanup.
export const renewalReserveMs = 300_000;
export const renewalExpiry = 'RER_CREDENTIAL_EXPIRES_AT';
