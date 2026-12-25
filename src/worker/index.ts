/**
 * The Worker: serves the static app (build/) and a remote MCP server at /mcp so
 * Claude can weigh decisions. /mcp is open until the MCP_TOKEN secret is set or
 * a key is made from IO (mcp-keys.ts); then it needs "Authorization: Bearer <key>".
 */
import { decisionTools, INSTRUCTIONS } from './decision';
import { hubKeys, mcpCaller, type KeysEnv } from './mcp-keys';
import { serveMcp } from './mcp-rpc';

export { McpKeys } from './mcp-keys';

interface Env extends KeysEnv {
	ASSETS: { fetch(request: Request): Promise<Response> };
}

export async function handleMcp(request: Request, env: Env): Promise<Response> {
	if (!(await mcpCaller(request, env))) {
		return new Response('Unauthorized', { status: 401, headers: { 'www-authenticate': 'Bearer' } });
	}
	const tools = decisionTools(new URL(request.url).origin);
	return serveMcp(request, { name: 'thing', version: '1.0.0', instructions: INSTRUCTIONS, tools });
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		if (new URL(request.url).pathname === '/mcp') return handleMcp(request, env);
		const keys = await hubKeys(request, env, 'thing', ['write']);
		if (keys) return keys;
		return env.ASSETS.fetch(request);
	}
};
