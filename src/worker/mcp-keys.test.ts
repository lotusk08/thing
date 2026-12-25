import { describe, expect, it } from 'vitest';
import worker from './index';
import { McpKeys, verifyKeyTicket } from './mcp-keys';

const SECRET = 'a-test-secret-that-is-long-enough-for-hub';
let n = 0;

interface Answer {
	token?: string;
	key?: { id: string; name: string; scope: string };
	keys?: { id: string; kind: string; lastUsedAt: number | null }[];
	[field: string]: unknown;
}

function world(extra: Record<string, unknown> = {}) {
	const map = new Map<string, unknown>();
	const storage = {
		get: (key: string) => Promise.resolve(map.get(key)),
		put: (key: string, value: unknown) => {
			map.set(key, structuredClone(value));
			return Promise.resolve();
		},
		delete: (key: string) => Promise.resolve(map.delete(key)),
		list: ({ prefix }: { prefix: string }) => Promise.resolve(new Map([...map].filter(([key]) => key.startsWith(prefix))))
	};
	const book = new McpKeys({ storage });
	return {
		ASSETS: { fetch: () => Promise.resolve(new Response('app')) },
		HUB_SECRET: SECRET,
		MCP_KEYS: { idFromName: () => 'main', get: () => book },
		...extra
	};
}

function b64url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '');
}

async function ticket(kind = 'k1', app = 'thing', secret = SECRET) {
	const body = `${kind}.${app}.${Date.now() + 60_000}.nonce-${String(++n).padStart(12, '0')}`;
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
	return `${body}.${b64url(new Uint8Array(sig))}`;
}

async function hub(env: ReturnType<typeof world>, path: string, init: { method?: string; body?: unknown; kind?: string } = {}) {
	const res = await worker.fetch(
		new Request(`https://thing.test${path}`, {
			method: init.method ?? 'GET',
			headers: {
				authorization: `Hub ${await ticket(init.kind)}`,
				'content-type': 'application/json'
			},
			body: init.body ? JSON.stringify(init.body) : undefined
		}),
		env
	);
	return { status: res.status, body: (await res.json()) as Answer };
}

async function mcp(env: ReturnType<typeof world>, token?: string) {
	const res = await worker.fetch(
		new Request('https://thing.test/mcp', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				...(token ? { authorization: `Bearer ${token}` } : {})
			},
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
		}),
		env
	);
	return res.status;
}

describe('MCP keys from IO', () => {
	it('stays open until the first key, then takes only live keys', async () => {
		const env = world();
		expect(await mcp(env)).toBe(200);
		const made = await hub(env, '/api/hub/keys', {
			method: 'POST',
			body: { name: 'Claude', scope: 'read' }
		});
		expect(made.status).toBe(201);
		expect(made.body.token).toMatch(/^thing_key_/);
		expect(made.body.key).toMatchObject({ name: 'Claude', scope: 'write' });
		expect(await mcp(env)).toBe(401);
		expect(await mcp(env, 'thing_key_nope')).toBe(401);
		expect(await mcp(env, made.body.token)).toBe(200);
		const listed = await hub(env, '/api/hub/keys');
		expect(listed.body).toMatchObject({
			v: 1,
			app: 'thing',
			scopes: ['write']
		});
		expect(JSON.stringify(listed.body)).not.toContain(made.body.token);
		expect(listed.body.keys?.[0]?.lastUsedAt).toBeGreaterThan(0);
		expect(
			(
				await hub(env, '/api/hub/keys/revoke', {
					method: 'POST',
					body: { id: made.body.key?.id }
				})
			).status
		).toBe(200);
		expect(await mcp(env, made.body.token)).toBe(401);
	});

	it('keeps the shared token working and listed', async () => {
		const env = world({ MCP_TOKEN: 'shared-token-123456' });
		expect(await mcp(env)).toBe(401);
		expect(await mcp(env, 'shared-token-123456')).toBe(200);
		expect((await hub(env, '/api/hub/keys')).body.keys?.[0]).toMatchObject({
			id: 'shared',
			kind: 'shared'
		});
	});

	it('takes only a fresh key ticket for this app', async () => {
		const env = world();
		expect((await hub(env, '/api/hub/keys', { kind: 's1' })).status).toBe(401);
		expect(await verifyKeyTicket(SECRET, 'thing', await ticket('k1', 'plan'))).toBeNull();
		expect(await verifyKeyTicket(SECRET, 'thing', await ticket('k1', 'thing', SECRET + 'x'))).toBeNull();
		const once = await ticket();
		const call = () =>
			worker.fetch(
				new Request('https://thing.test/api/hub/keys', {
					headers: { authorization: `Hub ${once}` }
				}),
				env
			);
		expect((await call()).status).toBe(200);
		expect((await call()).status).toBe(401);
	});
});
