/**
 * MCP tools for Things: describe the six frameworks, and weigh a decision with
 * them using the app's own scoring (core/), returning the scoreboard and a link
 * that opens the same decision in the app.
 */
import { newDecision } from '../lib/core/decision';
import { decisionHash } from '../lib/core/link';
import { toMarkdown } from '../lib/core/markdown';
import type { AnyModel } from '../lib/core/model';
import { models } from '../lib/core/models';
import { choicesOf, normalizeInputs, type Field, type Fields } from '../lib/core/schema';
import { buildScoreboard } from '../lib/core/scoreboard';
import { MAX_OPTIONS, MIN_OPTIONS, type Decision, type Estimate, type ModelId } from '../lib/core/types';
import { isRecord } from '../lib/core/util';
import { ToolError, type McpTool } from './mcp-rpc';

/** Option ids are o1…o5, in the order the options are given. */
const optionId = (i: number) => `o${i + 1}`;

const IDS = `Options get the ids o1, o2, … in the order you list them; inputs keyed per option ("perOption") use those ids as keys, and "optionSet" values are lists of them.`;

export const INSTRUCTIONS = `Things (thing.stevehoang.com) is Steve's decision app: it weighs 2–5 options with six frameworks (Six Thinking Hats, Weighted Decision Matrix, Pros/Cons + 10-10-10, Pre-mortem, Fishbone, Regret / Coin Flip) and compares their 0–100 scores side by side. Decisions are kept in the user's browser, so a decision travels as a link. Call list_frameworks to see each framework's inputs, then weigh_decision with the user's options and your best reading of their situation; show the scoreboard and give the link that opens it in the app, where they can adjust every input. Say which numbers are your estimates and ask the user to check them.`;

function describeField(f: Field, decision: Decision): Record<string, unknown> | null {
	switch (f.kind) {
		case 'hidden':
			return null;
		case 'number':
			return { key: f.key, label: f.label, type: 'number', min: f.min, max: f.max, step: f.step ?? 1, default: f.default, ...(f.ends ? { ends: f.ends } : {}), ...(f.help ? { help: f.help } : {}) };
		case 'text':
			return { key: f.key, label: f.label, type: 'text', ...(f.help ? { help: f.help } : {}) };
		case 'choice':
			return { key: f.key, label: f.label, type: 'choice', choices: choicesOf(f, decision).map((c) => c.value), ...(f.help ? { help: f.help } : {}) };
		case 'optionSet':
			return { key: f.key, label: f.label, type: 'optionSet', ...(f.help ? { help: f.help } : {}) };
		case 'group':
			return { key: f.key, label: f.label, type: 'group', fields: describeFields(f.fields, decision), ...(f.help ? { help: f.help } : {}) };
		case 'perOption':
			return { key: f.key, label: f.label, type: 'perOption', fields: describeFields(f.fields, decision), ...(f.help ? { help: f.help } : {}) };
		case 'list':
			return { key: f.key, label: f.label, type: 'list', ...(f.max ? { max: f.max } : {}), item: describeFields(f.fields, decision), ...(f.help ? { help: f.help } : {}) };
	}
}

function describeFields(fields: Fields, decision: Decision): Record<string, unknown>[] {
	return fields.flatMap((f): Record<string, unknown>[] => {
		const described = describeField(f, decision);
		return described ? [described] : [];
	});
}

function decisionOf(title: string, labels: string[], notes: string): Decision {
	return { ...newDecision(), title, notes, options: labels.map((label, i) => ({ id: optionId(i), label })) };
}

function labelsOf(value: unknown): string[] {
	if (!Array.isArray(value) || value.length < MIN_OPTIONS || value.length > MAX_OPTIONS || !value.every((v) => typeof v === 'string' && v.trim())) {
		throw new ToolError(`options must be ${MIN_OPTIONS}–${MAX_OPTIONS} option names.`);
	}
	return value.map((v: string) => v.trim().slice(0, 200));
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export function decisionTools(origin: string): McpTool[] {
	const app = `${origin.replace(/\/+$/, '')}/`;
	return [
		{
			name: 'list_frameworks',
			title: 'List the decision frameworks',
			description: `List the six frameworks Things uses, with the inputs each one takes (keys, types, ranges and what the ends of each scale mean). ${IDS}`,
			inputSchema: { type: 'object', properties: {}, additionalProperties: false },
			annotations: { readOnlyHint: true, openWorldHint: false },
			run: () => {
				const decision = decisionOf('', ['A', 'B'], '');
				return Promise.resolve({
					option_ids: IDS,
					frameworks: models.map((m) => ({ id: m.id, name: m.name, description: m.description, inputs: describeFields(m.inputsSchema, decision) }))
				});
			}
		},
		{
			name: 'weigh_decision',
			title: 'Weigh a decision',
			description: `Score 2–5 options with the frameworks you fill in, using the app's own formulas. Returns each framework's 0–100 score per option, its pick and confidence, the overall verdict, the scoreboard as Markdown, and a link that opens the whole decision in Things to adjust. Frameworks you leave out are not scored. Call list_frameworks first for the input keys. ${IDS} Values outside a scale are snapped to it.`,
			inputSchema: {
				type: 'object',
				properties: {
					title: { type: 'string', description: 'The decision as a question, e.g. "Take the job in Singapore?"' },
					options: { type: 'array', items: { type: 'string' }, minItems: MIN_OPTIONS, maxItems: MAX_OPTIONS, description: 'Option names; they get ids o1, o2, … in this order.' },
					notes: { type: 'string', description: 'Context: the facts behind the decision.' },
					inputs: {
						type: 'object',
						description: 'Per framework id (six-hats, matrix, pros-cons, premortem, fishbone, coin-flip): its inputs, shaped as list_frameworks describes.',
						additionalProperties: { type: 'object' }
					}
				},
				required: ['title', 'options', 'inputs'],
				additionalProperties: false
			},
			annotations: { readOnlyHint: true, openWorldHint: false },
			run: (args) => {
				const labels = labelsOf(args.options);
				const decision = decisionOf(text(args.title, 300), labels, text(args.notes, 4000));
				const raw = isRecord(args.inputs) ? args.inputs : {};
				const unknown = Object.keys(raw).filter((id) => !models.some((m) => m.id === id));
				if (unknown.length) throw new ToolError(`Unknown framework id: ${unknown.join(', ')}. Use ${models.map((m) => m.id).join(', ')}.`);
				const inputs = Object.fromEntries(models.map((m) => [m.id, normalizeInputs(m.inputsSchema, raw[m.id], decision)]));
				const touched = Object.fromEntries(models.map((m) => [m.id, m.id in raw]));
				const estimates: Record<ModelId, Estimate | null> = Object.fromEntries(
					models.map((m: AnyModel) => [m.id, touched[m.id] ? m.compute(decision, inputs[m.id]!) : null])
				);
				const board = buildScoreboard(decision, models, estimates);
				const first = models.find((m) => touched[m.id])?.id ?? models[0]!.id;
				const label = (id?: string) => (id ? decision.options.find((o) => o.id === id)?.label : undefined);
				return Promise.resolve({
					link: app + decisionHash({ decision, inputs: Object.fromEntries(Object.entries(inputs).filter(([id]) => touched[id])), touched, active: first, view: 'form' }),
					verdict: { text: board.verdict.text, leader: label(board.verdict.leader), confidence: board.verdict.confidence, frameworks_scored: board.verdict.filled, agree: board.verdict.agree },
					frameworks: models.flatMap((m): Record<string, unknown>[] => {
						const e = estimates[m.id];
						if (!touched[m.id]) return [];
						if (!e) return [{ id: m.id, name: m.name, scored: false, note: 'Not enough input to score yet.' }];
						return [{
							id: m.id,
							name: m.name,
							scores: Object.fromEntries(decision.options.map((o) => [o.label, e.perOption[o.id] ?? null])),
							pick: label(e.lean) ?? null,
							confidence: e.confidence,
							summary: e.summary
						}];
					}),
					markdown: toMarkdown(decision, models, estimates, board)
				});
			}
		}
	];
}
