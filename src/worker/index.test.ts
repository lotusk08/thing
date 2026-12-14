import { describe, expect, it } from 'vitest';
import { readDecisionHash } from '../lib/core/link';
import worker from './index';

const env = { ASSETS: { fetch: () => Promise.resolve(new Response('app')) } };
let id = 0;

async function rpc(method: string, params?: unknown, headers: Record<string, string> = {}, target: object = env) {
	const response = await worker.fetch(
		new Request('https://thing.stevehoang.com/mcp', {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers },
			body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })
		}),
		target as typeof env
	);
	return { status: response.status, body: response.status === 200 ? ((await response.json()) as { result: Record<string, unknown>; error?: { code: number } }) : null };
}

async function tool(name: string, args: Record<string, unknown>) {
	const { body } = await rpc('tools/call', { name, arguments: args });
	const result = body!.result as { isError?: boolean; content: { text: string }[] };
	return { error: Boolean(result.isError), text: result.content[0]!.text };
}

const singapore = {
	title: 'Take the job in Singapore?',
	options: ['Singapore', 'Stay in HCMC'],
	inputs: {
		matrix: {
			criteria: [
				{ name: 'Savings', weight: 9, scores: { o1: { score: 9 }, o2: { score: 5 } } },
				{ name: 'Near parents', weight: 8, scores: { o1: { score: 3 }, o2: { score: 10 } } }
			]
		},
		'six-hats': { hats: { o1: { white: 4, red: 4, black: 3, yellow: 5, green: 4, blue: 3 }, o2: { white: 3, red: 3, black: 2, yellow: 2, green: 2, blue: 4 } } }
	}
};

describe('mcp', () => {
	it('serves the app outside /mcp', async () => {
		expect(await (await worker.fetch(new Request('https://thing.stevehoang.com/'), env)).text()).toBe('app');
	});

	it('initializes and lists its tools', async () => {
		const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
		expect(init.body!.result).toMatchObject({ protocolVersion: '2025-03-26', serverInfo: { name: 'thing' } });
		const tools = (await rpc('tools/list')).body!.result.tools as { name: string }[];
		expect(tools.map((t) => t.name)).toEqual(['list_frameworks', 'weigh_decision']);
	});

	it('describes every framework without hidden fields', async () => {
		const listed = JSON.parse((await tool('list_frameworks', {})).text) as { frameworks: { id: string; inputs: unknown[] }[] };
		expect(listed.frameworks.map((f) => f.id)).toEqual(['six-hats', 'matrix', 'pros-cons', 'premortem', 'fishbone', 'coin-flip']);
		expect(JSON.stringify(listed)).not.toContain('"hidden"');
	});

	it('scores only the frameworks given and links the same decision', async () => {
		const weighed = JSON.parse((await tool('weigh_decision', singapore)).text) as {
			link: string;
			frameworks: { id: string; scores: Record<string, number> }[];
			verdict: { frameworks_scored: number };
			markdown: string;
		};
		expect(weighed.frameworks.map((f) => f.id)).toEqual(['six-hats', 'matrix']);
		expect(weighed.verdict.frameworks_scored).toBe(2);
		expect(Object.keys(weighed.frameworks[1]!.scores)).toEqual(['Singapore', 'Stay in HCMC']);
		expect(weighed.markdown).toContain('## Take the job in Singapore?');
		const linked = readDecisionHash(new URL(weighed.link).hash) as { decision: { options: { label: string }[] }; touched: Record<string, boolean> };
		expect(weighed.link.startsWith('https://thing.stevehoang.com/#decision=')).toBe(true);
		expect(linked.decision.options.map((o) => o.label)).toEqual(['Singapore', 'Stay in HCMC']);
		expect(linked.touched).toMatchObject({ matrix: true, 'six-hats': true, premortem: false });
	});

	it('refuses too few options and unknown frameworks', async () => {
		expect((await tool('weigh_decision', { ...singapore, options: ['Only one'] })).error).toBe(true);
		expect((await tool('weigh_decision', { ...singapore, inputs: { swot: {} } })).error).toBe(true);
	});

	it('needs the token once MCP_TOKEN is set', async () => {
		const locked = { ...env, MCP_TOKEN: 's3cret' };
		expect((await rpc('ping', undefined, {}, locked)).status).toBe(401);
		expect((await rpc('ping', undefined, { authorization: 'Bearer s3cret' }, locked)).status).toBe(200);
	});
});
