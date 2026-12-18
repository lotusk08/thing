import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';
import svelteConfig from './svelte.options.js';

export default defineConfig({
	plugins: [sveltekit(svelteConfig)],
	test: {
		include: ['src/**/*.test.ts'],
		environment: 'node'
	}
});
