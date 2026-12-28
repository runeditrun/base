/** One D1 fragment, bound in order. */
export interface OwnerClaimStatusSql { sql: string; params?: unknown[] }
/** The seed's Business import door, for the read's revoked keys and switch. */
export interface OwnerClaimImportDoor {
  /** Its import-kit installation key (ik_door_settings / ik_door_revoked_keys). */
  key?: string;
  /** Whether it is open without a Business link; defaults to its stored switch. A door without import-kit tables has to name it. */
  enabled?: OwnerClaimStatusSql;
}
export interface OwnerClaimStatusOptions<Env> {
  /** The D1 binding holding operator-auth's owner (default DB). */
  binding?: string;
  importDoor?: (env: Env) => OwnerClaimImportDoor;
  /** Whether this owner can get in from the app's own sign-in page now; undefined when it cannot tell. Left out, the answer does not say. */
  ownerCanSignIn?: (env: Env, ownerId: string) => boolean | undefined | Promise<boolean | undefined>;
}
export const OWNER_CLAIM_STATUS_PATH: '/api/rer/owner-claim-status';
export const OWNER_CLAIM_DOOR_HEADER: 'rer-owner-claim-door';
export const IMPORT_SWITCH_HEADER: 'rer-import-switch';
export function ownerClaimStatusResponse<Env>(request: Request, env: Env, options?: OwnerClaimStatusOptions<Env>): Promise<Response>;
export function withOwnerClaimStatus<Env, Handler extends { fetch?: (request: never, env: Env, execution: never) => unknown }>(worker: Handler, options?: OwnerClaimStatusOptions<Env>): Handler;
