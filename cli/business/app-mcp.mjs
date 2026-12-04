import { mcpHeaders, mcpProtocolVersion } from './questions.mjs';
import { withMcpBearer } from './mcp-token-cache.mjs';

export async function appMcpClient(business, state, grants) {
 const cache = await grants.connect(business, state);
 let sequence = 0;
 async function exchange(method, params, notification = false) {
  const id = ++sequence;
  const body = JSON.stringify({ jsonrpc: '2.0', ...(!notification ? { id } : {}), method, params });
  return withMcpBearer(cache, async ({ resource, access_token: token }) => {
   let response;
   try {
    response = await fetch(resource, {
     method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
     headers: { ...mcpHeaders, 'content-type': 'application/json', authorization: `Bearer ${token}` }, body,
    });
   } catch { throw Error('Could not reach the paired app’s MCP door.'); }
   if (response.status === 401 || notification && response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 401) throw Object.assign(Error('The paired app refused its bearer (HTTP 401). Check pairing and owner verification in Business.'), { status: 401 });
    return null;
   }
   const invalid = () => Error(`The paired app returned an invalid MCP response (HTTP ${response.status}).`);
   let rpc;
   try {
    const text = await response.text();
    if (text.length > 2_000_000) throw Error();
    const received = JSON.parse(text);
    rpc = JSON.parse(grants.mask(JSON.stringify(received), token));
   } catch { throw invalid(); }
   if (rpc?.jsonrpc !== '2.0' || rpc.id !== id) throw invalid();
   if (Object.hasOwn(rpc, 'error')) {
    if (Object.hasOwn(rpc, 'result') || !Number.isInteger(rpc.error?.code) || typeof rpc.error.message !== 'string') throw invalid();
   } else if (!response.ok || !Object.hasOwn(rpc, 'result')) throw invalid();
   return rpc;
  });
 }

 const { result } = await exchange('initialize', { protocolVersion: mcpProtocolVersion, capabilities: {}, clientInfo: { name: 'rer-business', version: '1.0.0' } });
 if (result?.protocolVersion !== mcpProtocolVersion || !result.serverInfo) throw Error('The paired app did not initialize its MCP door with the supported revision.');
 await exchange('notifications/initialized', {}, true);
 return { exchange, initialized: { serverInfo: result.serverInfo, instructions: result.instructions, capabilities: { tools: {} } } };
}
