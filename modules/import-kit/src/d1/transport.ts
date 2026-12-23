import { RPC_LIMIT, rpcBytes, wireBatch } from '../../../d1-transport/index.mjs';
import type { D1Sql } from './types.ts';
import { checkSql } from './budget.ts';

/** What the effects of one reversal batch may put on the wire when the caller
 * sets no transport policy. The rest of D1's 32 MiB call is left to that batch's
 * fences and report; an effect larger than this is still reversed, by itself. */
export const REVERSAL_BATCH_BYTES = RPC_LIMIT / 2;
/** Includes JSON escaping and SQL, including both actual authority predicates.
 * Each member is encoded separately, never the complete import's transport. */
export function batchBytes(statements: D1Sql[]): number {
  for (const statement of statements) checkSql(statement);
  return rpcBytes(wireBatch(statements));
}
