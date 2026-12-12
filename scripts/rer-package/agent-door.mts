import type { AgentDoorOptions, InstallerJob, ToolContext } from '@runeditrun/rer/internal/modules/agent-door/types.ts'
import type { AuditRow } from '@runeditrun/rer/internal/modules/agent-door/audit.ts'

const jobs: InstallerJob[] = [
  { id: 'lookup', title: 'Find records', scopes: ['records:read'] },
  { id: 'review', title: 'Review records', scopes: ['records:read'], specialist: 'reviewer' },
]

export function configure(options: AgentDoorOptions, secret: string) {
  if (options.installer) options.installer.jobs = jobs
  options.erasure = {
    secret,
    async fenced(name, args, ctx) {
      return name === 'lookup' && args.operation === ctx.operationId
    },
  }
}

export function erasedAt(row: AuditRow, id: string): string | undefined {
  return row.tombstone?.erasure_id === id ? row.tombstone.at : undefined
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T
export type Contract = [
  Assert<Equal<InstallerJob, { id: string; title: string; scopes: string[]; specialist?: string | null }>>,
  Assert<Equal<AuditRow['tombstone'], { erasure_id: string; at: string } | undefined>>,
  Assert<Equal<AgentDoorOptions['erasure'], {
    secret: string
    fenced(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<boolean>
  } | undefined>>,
]
