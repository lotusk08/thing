import { describe, expect, it } from 'vitest';
import { decisionHash, readDecisionHash } from './link';

describe('decision links', () => {
	it('round-trips a decision, Vietnamese and emoji included', () => {
		const saved = { decision: { title: 'Mở chi nhánh ở Đà Nẵng? 🏢', options: [{ id: 'o1', label: 'Có' }] }, active: 'matrix' };
		const hash = decisionHash(saved);
		expect(hash).toMatch(/^#decision=[\w-]+$/);
		expect(readDecisionHash(hash)).toEqual(saved);
	});

	it('reads nothing from other hashes or broken ones', () => {
		expect(readDecisionHash('')).toBeNull();
		expect(readDecisionHash('#map=abc')).toBeNull();
		expect(readDecisionHash('#decision=%%%')).toBeNull();
		expect(readDecisionHash(`#decision=${btoa('[1,2]')}`)).toBeNull();
	});
});
