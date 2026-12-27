import { isBlank, newDecision, newOption, parseDecision } from './core/decision';
import { demo } from './core/demo';
import { readDecisionHash } from './core/link';
import { listAt, type Add, type Ref } from './core/diagram';
import { toMarkdown } from './core/markdown';
import { models } from './core/models';
import { createItem, normalizeInputs } from './core/schema';
import { buildScoreboard } from './core/scoreboard';
import { MAX_OPTIONS, MIN_OPTIONS, type Decision, type Estimate, type ModelId, type OptionId } from './core/types';
import { isRecord } from './core/util';

const STORAGE_KEY = 'things:v1';

type Inputs = Record<string, unknown>;

/** Each model's form, or its map. */
export type View = 'form' | 'map';

interface Saved {
	decision: Decision;
	inputs: Record<ModelId, Inputs>;
	/** Models the user has interacted with; untouched models show an empty scoreboard column. */
	touched: Record<ModelId, boolean>;
	active: ModelId;
	view: View;
}

/** Every model's inputs, complete and valid for `d`, from anything raw (stored, the demo, nothing). */
const normalized = (raw: Record<string, unknown>, d: Decision): Record<ModelId, Inputs> =>
	Object.fromEntries(models.map((m) => [m.id, normalizeInputs(m.inputsSchema, raw[m.id], d)]));

function fresh(): Saved {
	const decision = newDecision();
	return { decision, inputs: normalized({}, decision), touched: {}, active: models[0]!.id, view: 'form' };
}

/** A saved decision from anything raw (stored, or a link), or null if unusable. */
function parseSaved(raw: unknown): Saved | null {
	const decision = isRecord(raw) ? parseDecision(raw.decision) : null;
	if (!isRecord(raw) || !decision) return null;
	const inputs = isRecord(raw.inputs) ? raw.inputs : {};
	const touched = isRecord(raw.touched) ? raw.touched : {};
	return {
		decision,
		inputs: normalized(inputs, decision),
		touched: Object.fromEntries(models.map((m) => [m.id, touched[m.id] === true])),
		active: models.find((m) => m.id === raw.active)?.id ?? models[0]!.id,
		view: raw.view === 'map' ? 'map' : 'form'
	};
}

function load(): Saved {
	try {
		return parseSaved(JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? 'null')) ?? fresh();
	} catch {
		return fresh();
	}
}

/**
 * A decision opened from a `#decision=` link (core/link.ts). It replaces the one on
 * this device, after asking unless that one is `blank`. The hash is cleared either
 * way, so a reload keeps what was chosen.
 */
function fromLink(blank: boolean): Saved | null {
	const location = globalThis.location;
	if (!location?.hash) return null;
	const linked = parseSaved(readDecisionHash(location.hash));
	if (!linked) return null;
	globalThis.history?.replaceState(null, '', location.pathname + location.search);
	if (blank || globalThis.confirm?.('Open the decision in this link? It replaces the one on this device.')) return linked;
	return null;
}

/** Nothing entered: no title, notes or option names, and no model touched. */
const untouched = (s: Pick<Saved, 'decision' | 'touched'>) => isBlank(s.decision) && !Object.values(s.touched).some(Boolean);

const stored = load();
const initial = fromLink(untouched(stored)) ?? stored;

class DecisionStore {
	decision = $state<Decision>(initial.decision);
	inputs = $state<Record<ModelId, Inputs>>(initial.inputs);
	touched = $state<Record<ModelId, boolean>>(initial.touched);
	active = $state<ModelId>(initial.active);
	view = $state<View>(initial.view);

	readonly models = models;

	activeModel = $derived(models.find((m) => m.id === this.active) ?? models[0]!);

	estimates = $derived.by(() => {
		const d = $state.snapshot(this.decision);
		const out: Record<ModelId, Estimate | null> = {};
		for (const m of models) {
			out[m.id] = this.touched[m.id]
				? m.compute(d, normalizeInputs(m.inputsSchema, $state.snapshot(this.inputs[m.id]), d))
				: null;
		}
		return out;
	});

	board = $derived(buildScoreboard(this.decision, models, this.estimates));

	/** The active model's map (core/diagram.ts), from its inputs as compute() sees them. */
	diagram = $derived.by(() => {
		const m = this.activeModel;
		const d = $state.snapshot(this.decision);
		return m.diagram?.(d, normalizeInputs(m.inputsSchema, $state.snapshot(this.inputs[m.id]), d));
	});

	/** Nothing entered yet: the topbar offers the demo rather than a new decision. */
	blank = $derived(untouched(this));

	canAddOption = $derived(this.decision.options.length < MAX_OPTIONS);
	canRemoveOption = $derived(this.decision.options.length > MIN_OPTIONS);

	/** Returns the new option's id, or undefined at the limit. */
	addOption(): OptionId | undefined {
		if (!this.canAddOption) return;
		const option = newOption();
		this.decision.options.push(option);
		this.#syncInputs();
		return option.id;
	}

	removeOption(id: OptionId) {
		if (!this.canRemoveOption) return;
		this.decision.options = this.decision.options.filter((o) => o.id !== id);
		this.#syncInputs();
	}

	touch(id: ModelId) {
		if (!this.touched[id]) this.touched[id] = true;
	}

	resetModel(id: ModelId) {
		const m = models.find((x) => x.id === id);
		if (!m) return;
		this.inputs[id] = normalizeInputs(m.inputsSchema, undefined, $state.snapshot(this.decision));
		this.touched[id] = false;
	}

	/** Add an item from a model's map, with the fields it presets; returns its id. */
	addItem(model: ModelId, add: Add): string | undefined {
		const list = listAt(this.inputs[model], add.path);
		if (!list || list.length >= (add.list.max ?? Infinity)) return;
		const item = createItem(add.list, $state.snapshot(this.decision), $state.snapshot(list));
		list.push({ ...item, ...add.preset });
		this.touch(model);
		return item.id;
	}

	removeItem(model: ModelId, ref: Pick<Ref, 'path' | 'id'>) {
		const list = listAt(this.inputs[model], ref.path);
		const i = list?.findIndex((x) => x.id === ref.id) ?? -1;
		if (i < 0) return;
		list!.splice(i, 1);
		this.touch(model);
	}

	startOver() {
		this.#take(fresh());
	}

	/** The demo decision (core/demo.ts), every model it fills marked as entered. */
	loadDemo() {
		const { decision, inputs } = demo();
		this.#take({
			decision,
			inputs: normalized(inputs, decision),
			touched: Object.fromEntries(models.map((m) => [m.id, m.id in inputs])),
			active: models[0]!.id
		});
	}

	/** A link opened while the app is already on screen: only the hash changes, so nothing reloads. */
	openLink() {
		const linked = fromLink(this.blank);
		if (!linked) return;
		this.#take(linked);
		this.view = linked.view;
	}

	/** Put a whole decision in place. The view stays as it is. */
	#take(next: Omit<Saved, 'view'>) {
		this.decision = next.decision;
		this.inputs = next.inputs;
		this.touched = next.touched;
		this.active = next.active;
	}

	markdown(): string {
		return toMarkdown($state.snapshot(this.decision), models, this.estimates, this.board);
	}

	/** Save to localStorage whenever anything changes. Returns a cleanup function. */
	persist(): () => void {
		return $effect.root(() => {
			$effect(() => {
				const json = JSON.stringify({
					decision: this.decision,
					inputs: this.inputs,
					touched: this.touched,
					active: this.active,
					view: this.view
				});
				try {
					localStorage.setItem(STORAGE_KEY, json);
				} catch {
					// Storage full or unavailable (private mode): keep working in memory.
				}
			});
		});
	}

	/** Re-shape every model's inputs after options change (adds per-option entries, drops stale ones). */
	#syncInputs() {
		const d = $state.snapshot(this.decision);
		for (const m of models) this.inputs[m.id] = normalizeInputs(m.inputsSchema, $state.snapshot(this.inputs[m.id]), d);
	}
}

export const store = new DecisionStore();
