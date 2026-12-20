import { describe, expect, it } from 'vitest';
import { fileName } from './io';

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
