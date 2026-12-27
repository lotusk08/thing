import { afterEach, describe, expect, it, vi } from 'vitest';
import { decisionHash } from './core/link';

const options = [
	{ id: 'a', label: 'Yes' },
	{ id: 'b', label: 'No' }
];
const saved = (title: string) => ({ decision: { title, notes: '', options }, inputs: {}, touched: {} });

/** The store as it starts on a device that holds `stored`, opened at `hash`. */
async function start(stored: object | null, hash: string, answer = false) {
	const confirm = vi.fn(() => answer);
	const location = { hash, pathname: '/', search: '' };
	vi.resetModules();
	vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(stored), setItem: () => {} });
	vi.stubGlobal('location', location);
	vi.stubGlobal('history', { replaceState: () => (location.hash = '') });
	vi.stubGlobal('confirm', confirm);
	const { store } = await import('./state.svelte');
	return { store, confirm, location };
}

afterEach(() => vi.unstubAllGlobals());

describe('a decision opened from a link', () => {
	it('opens without asking when nothing is entered yet', async () => {
		const { store, confirm } = await start(null, decisionHash(saved('Linked')));
		expect(confirm).not.toHaveBeenCalled();
		expect(store.decision.title).toBe('Linked');
	});

	it('asks before it replaces a decision, and keeps that one on No', async () => {
		const { store, confirm, location } = await start(saved('Mine'), decisionHash(saved('Linked')));
		expect(confirm).toHaveBeenCalledOnce();
		expect(store.decision.title).toBe('Mine');
		expect(location.hash).toBe('');
	});

	it('replaces it on Yes', async () => {
		const { store } = await start(saved('Mine'), decisionHash(saved('Linked')), true);
		expect(store.decision.title).toBe('Linked');
	});

	it('opens in a tab that already shows the app', async () => {
		const { store, confirm, location } = await start(null, '');
		location.hash = decisionHash(saved('Linked'));
		store.openLink();
		expect(confirm).not.toHaveBeenCalled();
		expect(store.decision.title).toBe('Linked');

		location.hash = decisionHash(saved('Another'));
		store.openLink();
		expect(confirm).toHaveBeenCalledOnce();
		expect(store.decision.title).toBe('Linked');
	});
});
