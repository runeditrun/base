import type { AgentDoorOptions } from './types.ts'

/** What an agent needs to connect, ready to copy. The seed id and origin are checked by the registry and a key's id is a UUID, so
 * nothing here needs quoting. Each key has a connection name of its own, so that a second one does not collide with the first. */
export function ownKeyConnection({ seed, origin }: Pick<AgentDoorOptions, 'seed' | 'origin'>, { id, token: key }: { id: string; token: string }) {
  const address = `${origin}/mcp`, name = `${seed}-${id.slice(0, 6)}`
  return {
    address,
    claude_code: `claude mcp add --scope user --transport http ${name} ${address} --header "Authorization: Bearer ${key}"`,
    codex: `[mcp_servers.${name}]\nurl = "${address}"\nhttp_headers = { Authorization = "Bearer ${key}" }`,
  }
}

/** An address only this computer can open: the agent has to run here too. */
export const onlyThisComputer = (origin: string) => /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(origin).hostname)
