import type { GrantFacts } from './policy/decide.ts'
import { DocumentInvalid, isSha256, validateUndo, type PolicyDocument } from './policy/document.ts'
import type { NativeTarget, ToolContext, ToolDefinition } from './types.ts'
import { ToolRefusal } from './errors.ts'

/** The call as a grant-scoped rule sees it. Only the tool resolves its plan and undo, and only when a rule for this operation asks. */
export async function grantFacts(tool: ToolDefinition, name: string, args: Record<string, unknown>, ctx: ToolContext, target: NativeTarget | null, document: PolicyDocument | null): Promise<GrantFacts> {
  const facts: GrantFacts = { operation: name, target }
  if (!tool.grant || !document?.rules.some(rule => rule.operations?.includes(name) && (rule.plan_sha256 !== undefined || rule.undo !== undefined))) return facts
  const value: unknown = await tool.grant(args, ctx)
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => key !== 'plan_sha256' && key !== 'undo')) throw new ToolRefusal('grant_invalid')
  const { plan_sha256 = null, undo = null } = value as { plan_sha256?: unknown; undo?: unknown }
  if (plan_sha256 !== null && !isSha256(plan_sha256)) throw new ToolRefusal('grant_invalid')
  try { if (undo !== null) validateUndo(undo, '$.undo') } catch (cause) {
    if (cause instanceof DocumentInvalid) throw new ToolRefusal('grant_invalid')
    throw cause
  }
  return { ...facts, plan_sha256: plan_sha256 as string | null, undo: undo as GrantFacts['undo'] }
}
