import { refused } from './answers.ts'
import type { BusinessTokenKey } from './credentials.ts'
import type { Principal, Runtime, ToolContext, ToolDefinition } from './types.ts'

declare module './types.ts' {
  interface Runtime {
    businessBearer?: BusinessTokenKey
  }
}

// Only the original context during run can prepare a write. Null denotes an
// independent admission. Missing evidence for an immediate Business call fails closed.
const writes = new WeakMap<ToolContext, BusinessTokenKey | null>()

export async function runWithBearer(rt: Runtime, principal: Principal, tool: ToolDefinition, args: Record<string, unknown>, ctx: ToolContext) {
  if (tool.readOnly) return tool.run(args, ctx)
  if (rt.businessBearer) writes.set(ctx, rt.businessBearer)
  else if (ctx.door === 'embedded' || principal.source === 'local' || ctx.approvers.length) writes.set(ctx, null)
  try { return await tool.run(args, ctx) }
  finally { writes.delete(ctx) }
}

/** End the native SQL with WHERE or AND. Check meta.changes before dependent work. */
export function prepareBearerWrite(ctx: ToolContext, sql: string, ...bindings: unknown[]): D1PreparedStatement {
  const token = writes.get(ctx)
  if (token === undefined) throw refused('unauthenticated')
  if (token === null) return ctx.db.prepare(`${sql} 1`).bind(...bindings)
  // Match tokenRevoked's entire key, including the exact original expiry.
  return ctx.db.prepare(`${sql} (max(?, unixepoch('subsec')) < ? AND NOT EXISTS (
    SELECT 1 FROM agent_door_access_revocations
    WHERE issuer=? AND origin=? AND business=? AND installation_id=? AND token_id=? AND token_exp=?))`)
    .bind(...bindings, ctx.now() / 1000, token.expires,
      token.issuer, token.origin, token.business, token.installationId, token.tokenId, token.expires)
}
