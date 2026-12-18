import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// SvelteKit 3 takes its config through the Vite plugin (vite.config.ts); ESLint reads it too.
/** @type {import('@sveltejs/kit/vite').Config} */
const config = {
	preprocess: vitePreprocess(),
	compilerOptions: { runes: true },
	adapter: adapter(),
	// SvelteKit 3 dropped the built-in $lib; keep it as an alias so imports stay as they are.
	alias: { $lib: 'src/lib' }
};

export default config;
