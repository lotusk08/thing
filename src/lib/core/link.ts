/**
 * A whole decision in a link: `#decision=` and its JSON in base64url, so a decision
 * made elsewhere (e.g. by Claude over MCP) opens in the app. Pure; the app parses
 * what it reads like stored data.
 */
import { isRecord } from './util';

const PREFIX = 'decision=';
/** Links stay well under what browsers and chat apps keep. */
const MAX_LINK_JSON = 60_000;

function toBase64Url(text: string): string {
	let binary = '';
	for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): string {
	const padded = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
	return new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)));
}

/** The hash (with its #) that carries `saved`. */
export function decisionHash(saved: Record<string, unknown>): string {
	const json = JSON.stringify(saved);
	if (json.length > MAX_LINK_JSON) throw new Error('This decision is too large for a link.');
	return `#${PREFIX}${toBase64Url(json)}`;
}

/** What a `#decision=` hash carries, or null when it carries none or is unreadable. */
export function readDecisionHash(hash: string): Record<string, unknown> | null {
	const raw = hash.replace(/^#/, '');
	if (!raw.startsWith(PREFIX)) return null;
	try {
		const value: unknown = JSON.parse(fromBase64Url(raw.slice(PREFIX.length)));
		return isRecord(value) ? value : null;
	} catch {
		return null;
	}
}
