// The agent verbs: `rer business FAMILY VERB` is one row here. A row names the Business MCP tool it calls, the argument a bare
// word fills (positional) and the arguments the call needs (required). A row's tool is one the Business server declares. A new
// tool needs one row; `rer business call TOOL --flag value` reaches a tool that has none yet.
export const rows = {
 'installations list': { tool: 'installations.list', about: 'The apps installed for this company, with their state and address' },
 'installation status': { tool: 'installation.status', positional: 'installation_id', required: ['installation_id'], about: 'One installed app: state, version, hosting, progress' },
 'domain set': { tool: 'business.domain.set', positional: 'domain', required: ['domain'], about: "Set the company's domain" },
 'domain prove': { tool: 'business.domain.prove', required: ['method'], about: 'Prove the domain: --method txt|cloudflare' },
 'import start': { tool: 'import.start', positional: 'app', required: ['app', 'source'], about: "Start moving an old tool's data into an app: --source TOOL" },
 'profile set': { tool: 'business.profile.set', required: ['profile'], about: 'Save the business profile: --profile JSON or --profile @FILE' },
 'plan draft': { tool: 'plan.draft', about: 'Draft the plan: --FIELD VALUE, or --args JSON' },
 'plan read': { tool: 'plan.read', about: 'Read the plan' },
 'plan request-approval': { tool: 'plan.request_approval', about: 'Request the plan review assigned by Business' },
};
// Short flag names for argument names, so `--app ID` is `--installation-id ID`.
export const aliases = { app: 'installation_id' };
export const families = [...new Set(Object.keys(rows).map(name => name.split(' ')[0]))];
export const agentFamilies = new Set([...families, 'tools', 'mcp', 'call']);
