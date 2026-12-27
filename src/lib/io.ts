/**
 * Save to IO: hand a file to IO's Save to IO page. IO opens in its own
 * window, says it is ready, takes the file by postMessage and uploads it
 * only when Steve presses Save to IO there. Nothing goes over the network
 * from this app.
 */
const IO = 'https://io.stevehoang.com';

export type IoFile = { name: string; mime: 'text/markdown'; text: string };

/** A file name from a decision's title: a plain slug, or the fallback. */
export function fileName(title: string, fallback: string, ext: string): string {
	const slug = title
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/đ/gi, 'd')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 60);
	return `${slug || fallback}.${ext}`;
}

/** The last hand-over's listener: IO's window has one name, so a new file takes the place of one not saved yet. */
let waiting: ((event: MessageEvent<{ type?: string } | null>) => void) | undefined;

/** Open IO's Save to IO page and hand it the file. False when the pop-up was blocked. */
export function saveToIo(file: IoFile): boolean {
	const win = window.open(`${IO}/shared/save?from=thing`, 'io-save');
	if (!win) return false;
	const listen = (event: MessageEvent<{ type?: string } | null>) => {
		if (event.origin !== IO || event.source !== win) return;
		if (event.data?.type === 'io-ready') win.postMessage({ type: 'io-save', ...file }, IO);
		if (event.data?.type === 'io-saved') window.removeEventListener('message', listen);
	};
	if (waiting) window.removeEventListener('message', waiting);
	waiting = listen;
	window.addEventListener('message', listen);
	return true;
}
