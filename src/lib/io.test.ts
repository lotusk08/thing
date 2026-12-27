import { describe, expect, it, vi } from 'vitest';
import { fileName, saveToIo } from './io';

describe('fileName', () => {
	it('makes a plain slug from the title', () => {
		expect(fileName('Move to Đà Nẵng?', 'decision', 'md')).toBe('move-to-da-nang.md');
	});

	it('falls back when the title has no letters', () => {
		expect(fileName('  ?! ', 'decision', 'md')).toBe('decision.md');
	});

	it('keeps names short', () => {
		expect(fileName('a'.repeat(90), 'decision', 'md')).toBe(`${'a'.repeat(60)}.md`);
	});
});

describe('saveToIo', () => {
	it('sends only the newest file when it is pressed again before saving', () => {
		const sent: string[] = [];
		const win = { postMessage: (m: { text: string }) => sent.push(m.text) };
		const target = new EventTarget();
		vi.stubGlobal('window', Object.assign(target, { open: () => win }));
		const ready = () => Object.assign(new Event('message'), { origin: 'https://io.stevehoang.com', source: win, data: { type: 'io-ready' } });
		const file = (text: string) => ({ name: 'a.md', mime: 'text/markdown' as const, text });
		saveToIo(file('old'));
		target.dispatchEvent(ready());
		saveToIo(file('new'));
		target.dispatchEvent(ready());
		vi.unstubAllGlobals();
		expect(sent).toEqual(['old', 'new']);
	});
});
