// Evidence only. The caller authenticates the observation and supplies the
// original command from trusted storage, never from the reply or a new grant.
export const exactCommand = 'operation=? AND decision=? AND approval=? AND runner=? AND seq=? AND target=? AND version=?'

export async function recordReceipt(db: D1Database, command: readonly (string | number)[], observation: { identity: unknown; receipt: string }) {
  if (JSON.stringify(observation.identity) !== JSON.stringify(command) ||
      typeof observation.receipt !== 'string' || !observation.receipt.trim()) throw new Error('unmatched_receipt')
  const saved = await db.prepare(`UPDATE test_queue SET receipt=? WHERE ${exactCommand} AND attempted=1
    AND receipt IS NULL AND EXISTS(SELECT 1 FROM test_source WHERE id=test_queue.target AND erasing=0)
    AND EXISTS(SELECT 1 FROM agent_door_approvals WHERE id=test_queue.approval AND json_extract(saved,'$.tombstone') IS NULL)`)
    .bind(observation.receipt, ...command).run()
  if (saved.meta.changes !== 1) throw new Error('missing_or_closed_attempt')
}
