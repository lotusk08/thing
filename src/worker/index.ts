/**
 * The Worker: serves the static app (build/) and a remote MCP server at /mcp so
 * Claude can weigh decisions. /mcp is open unless the MCP_TOKEN secret is set;
 * then it needs "Authorization: Bearer <MCP_TOKEN>".
 */
import { decisionTools, INSTRUCTIONS } from './decision';
import { bearer, serveMcp } from './mcp-rpc';

interface Env {
	ASSETS: { fetch(request: Request): Promise<Response> };
	MCP_TOKEN?: string;
}

async function sameSecret(a: string, b: string): Promise<boolean> {
	const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
	const [left, right] = await Promise.all([digest(a), digest(b)]);
	let differences = 0;
	for (let i = 0; i < left.length; i++) differences |= left[i]! ^ right[i]!;
	return differences === 0;
}

export async function handleMcp(request: Request, env: Env): Promise<Response> {
	const token = (env.MCP_TOKEN ?? '').trim();
	if (token && !(await sameSecret(token, bearer(request)))) {
		return new Response('Unauthorized', { status: 401, headers: { 'www-authenticate': 'Bearer' } });
	}
	const tools = decisionTools(new URL(request.url).origin);
	return serveMcp(request, { name: 'thing', version: '1.0.0', instructions: INSTRUCTIONS, tools });
}

export default {
	fetch(request: Request, env: Env): Promise<Response> {
		if (new URL(request.url).pathname === '/mcp') return handleMcp(request, env);
		return env.ASSETS.fetch(request);
	}
};
