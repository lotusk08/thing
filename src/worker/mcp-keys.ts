/**
 * Keys for /mcp, made and revoked from IO's Setup › MCP keys with a one-time "k1" hub ticket
 * signed with HUB_SECRET. Each key is kept only as a SHA-256 hash in the McpKeys Durable Object,
 * shows when it was last used and is revoked on its own. /mcp stays open until the first key is
 * made or MCP_TOKEN is set; the shared MCP_TOKEN keeps working while it is set.
 *
 *   GET  /api/hub/keys               the keys, never their tokens
 *   POST /api/hub/keys {name, scope} a new key; its token is answered once
 *   POST /api/hub/keys/revoke {id}   revoke one
 */

export type Scope = 'read' | 'write';

export interface KeyRow {
	id: string;
	kind: 'key' | 'shared';
	name: string;
	scope: Scope;
	createdAt: number | null;
	lastUsedAt: number | null;
	revokedAt: number | null;
}

interface Stored extends KeyRow {
	hash: string;
}

export interface Caller {
	id: string;
	name: string;
	write: boolean;
}

interface Storage {
	get<T>(key: string): Promise<T | undefined>;
	put(key: string, value: unknown): Promise<void>;
	delete(key: string): Promise<boolean>;
	list<T>(options: { prefix: string }): Promise<Map<string, T>>;
}

interface Stub {
	fetch(request: Request): Promise<Response>;
}

export interface KeysEnv {
	HUB_SECRET?: string;
	MCP_TOKEN?: string;
	MCP_KEYS?: { idFromName(name: string): unknown; get(id: unknown): Stub };
}

const USE_STAMP_MS = 5 * 60_000;
const TICKET_MS = 60_000;
const MAX_LIVE = 50;

function reply(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'content-type': 'application/json',
			'cache-control': 'no-store'
		}
	});
}

export class McpKeys {
	private store: Storage;

	constructor(state: { storage: unknown }) {
		this.store = state.storage as Storage;
	}

	async fetch(request: Request): Promise<Response> {
		const ask = (await request.json()) as Record<string, unknown>;
		const now = Number(ask.now);
		const text = (name: string) => (typeof ask[name] === 'string' ? ask[name] : '');
		switch (new URL(request.url).pathname) {
			case '/check':
				return reply(200, await this.check(text('hash'), now));
			case '/list':
				return reply(200, await this.list());
			case '/make':
				return reply(200, await this.make(text('id'), text('name'), ask.scope === 'read' ? 'read' : 'write', text('hash'), now));
			case '/revoke':
				return reply(200, await this.revoke(text('id'), now));
			case '/nonce':
				return reply(200, await this.useNonce(text('nonce'), Number(ask.expires), now));
			default:
				return reply(404, null);
		}
	}

	async check(hash: string, now: number): Promise<{ closed: boolean; caller: Caller | null }> {
		const closed = (await this.store.get<boolean>('closed')) === true;
		const id = hash ? await this.store.get<string>(`hash:${hash}`) : undefined;
		const row = id ? await this.store.get<Stored>(`key:${id}`) : undefined;
		if (!row || row.revokedAt !== null) return { closed, caller: null };
		if (!row.lastUsedAt || now - row.lastUsedAt > USE_STAMP_MS) {
			await this.store.put(`key:${row.id}`, { ...row, lastUsedAt: now });
		}
		return {
			closed,
			caller: { id: row.id, name: row.name, write: row.scope === 'write' }
		};
	}

	async list(): Promise<KeyRow[]> {
		const rows = [...(await this.store.list<Stored>({ prefix: 'key:' })).values()];
		return rows
			.sort((a, b) => Number(a.revokedAt !== null) - Number(b.revokedAt !== null) || (b.createdAt ?? 0) - (a.createdAt ?? 0))
			.map((row) => {
				const { hash, ...view } = row;
				void hash;
				return view;
			});
	}

	async make(id: string, name: string, scope: Scope, hash: string, now: number): Promise<KeyRow | null> {
		const live = (await this.list()).filter((row) => row.revokedAt === null).length;
		if (live >= MAX_LIVE || !id || !hash) return null;
		const row: Stored = {
			id,
			kind: 'key',
			name,
			scope,
			hash,
			createdAt: now,
			lastUsedAt: null,
			revokedAt: null
		};
		await this.store.put(`key:${id}`, row);
		await this.store.put(`hash:${hash}`, id);
		await this.store.put('closed', true);
		return {
			id,
			kind: 'key',
			name,
			scope,
			createdAt: now,
			lastUsedAt: null,
			revokedAt: null
		};
	}

	async revoke(id: string, now: number): Promise<boolean> {
		const row = await this.store.get<Stored>(`key:${id}`);
		if (!row || row.revokedAt !== null) return false;
		await this.store.put(`key:${id}`, { ...row, revokedAt: now });
		await this.store.delete(`hash:${row.hash}`);
		return true;
	}

	async useNonce(nonce: string, expires: number, now: number): Promise<boolean> {
		for (const [key, until] of await this.store.list<number>({
			prefix: 'nonce:'
		})) {
			if (until < now) await this.store.delete(key);
		}
		if (!nonce || (await this.store.get<number>(`nonce:${nonce}`)) !== undefined) return false;
		await this.store.put(`nonce:${nonce}`, expires);
		return true;
	}
}

const encoder = new TextEncoder();

function b64url(bytes: Uint8Array): string {
	let text = '';
	for (const byte of bytes) text += String.fromCharCode(byte);
	return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text: string): Uint8Array<ArrayBuffer> | null {
	if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
	try {
		const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4));
		const out = new Uint8Array(raw.length);
		for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
		return out;
	} catch {
		return null;
	}
}

async function hashToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', encoder.encode(token));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sameSecret(a: string, b: string): Promise<boolean> {
	const [left, right] = await Promise.all([hashToken(a), hashToken(b)]);
	let differences = 0;
	for (let i = 0; i < left.length; i++) differences |= left.charCodeAt(i) ^ right.charCodeAt(i);
	return differences === 0;
}

export async function verifyKeyTicket(
	secret: string | undefined,
	app: string,
	token: string,
	now = Date.now()
): Promise<{ nonce: string; expires: number } | null> {
	if (!secret || secret.length < 32 || token.length > 256) return null;
	const parts = token.split('.');
	if (parts.length !== 5) return null;
	const [kind, owner, exp, nonce, sigText] = parts as [string, string, string, string, string];
	if (kind !== 'k1' || owner !== app || !/^[0-9]{13}$/.test(exp)) return null;
	const expires = Number(exp);
	if (expires <= now || expires > now + 2 * TICKET_MS) return null;
	if (!/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) return null;
	const sig = fromB64url(sigText);
	if (!sig || sig.length !== 32) return null;
	const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
	const ok = await crypto.subtle.verify('HMAC', key, sig, encoder.encode(`${kind}.${owner}.${exp}.${nonce}`));
	return ok ? { nonce, expires } : null;
}

async function ask<T>(env: KeysEnv, path: string, body: Record<string, unknown>): Promise<T> {
	const book = env.MCP_KEYS!.get(env.MCP_KEYS!.idFromName('main'));
	const res = await book.fetch(
		new Request(`https://keys${path}`, {
			method: 'POST',
			body: JSON.stringify(body)
		})
	);
	return (await res.json()) as T;
}

function bearerOf(request: Request): string {
	const header = request.headers.get('authorization') ?? '';
	return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

/** Who may use /mcp: the shared MCP_TOKEN, a live key, or anyone ("open") before the first key. */
export async function mcpCaller(request: Request, env: KeysEnv, now = Date.now()): Promise<Caller | 'open' | null> {
	const token = bearerOf(request);
	const shared = (env.MCP_TOKEN ?? '').trim();
	if (shared && token && (await sameSecret(shared, token))) return { id: 'shared', name: '', write: true };
	if (!env.MCP_KEYS) return shared ? null : 'open';
	const { closed, caller } = await ask<{
		closed: boolean;
		caller: Caller | null;
	}>(env, '/check', {
		hash: token ? await hashToken(token) : '',
		now
	});
	if (caller) return caller;
	return shared || closed ? null : 'open';
}

const cleanName = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 60) : '');

/** The /api/hub/keys routes, or null for any other path. */
export async function hubKeys(request: Request, env: KeysEnv, app: string, scopes: Scope[]): Promise<Response | null> {
	const path = new URL(request.url).pathname;
	if (path !== '/api/hub/keys' && path !== '/api/hub/keys/revoke') return null;
	const header = request.headers.get('authorization') ?? '';
	const now = Date.now();
	const ticket = header.startsWith('Hub ') ? await verifyKeyTicket(env.HUB_SECRET, app, header.slice(4), now) : null;
	if (!ticket || !env.MCP_KEYS || !(await ask<boolean>(env, '/nonce', { ...ticket, now }))) {
		return reply(401, { error: 'Not allowed.' });
	}
	if (request.method === 'GET' && path === '/api/hub/keys') {
		const rows = await ask<KeyRow[]>(env, '/list', { now });
		const shared: KeyRow[] = (env.MCP_TOKEN ?? '').trim()
			? [
					{
						id: 'shared',
						kind: 'shared',
						name: 'Shared token (MCP_TOKEN)',
						scope: 'write',
						createdAt: null,
						lastUsedAt: null,
						revokedAt: null
					}
				]
			: [];
		return reply(200, { v: 1, app, scopes, keys: [...shared, ...rows] });
	}
	if (request.method !== 'POST') return reply(405, { error: 'Use GET or POST.' });
	const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
	if (path === '/api/hub/keys/revoke') {
		if (body.id === 'shared') {
			return reply(400, {
				error: 'The shared token is a Worker secret: remove MCP_TOKEN with wrangler to turn it off.'
			});
		}
		const done = await ask<boolean>(env, '/revoke', {
			id: typeof body.id === 'string' ? body.id : '',
			now
		});
		return done ? reply(200, { ok: true }) : reply(404, { error: 'No live key with that id.' });
	}
	const name = cleanName(body.name);
	if (!name)
		return reply(400, {
			error: 'Name the AI app this key is for, like ChatGPT or Cursor.'
		});
	const scope: Scope = body.scope === 'read' && scopes.includes('read') ? 'read' : (scopes.at(-1) ?? 'write');
	const token = `${app}_key_${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
	const id = `k_${b64url(crypto.getRandomValues(new Uint8Array(12)))}`;
	const key = await ask<KeyRow | null>(env, '/make', {
		id,
		name,
		scope,
		hash: await hashToken(token),
		now
	});
	if (!key)
		return reply(400, {
			error: 'There are 50 keys already. Revoke one you no longer use.'
		});
	return reply(201, { key, token });
}
