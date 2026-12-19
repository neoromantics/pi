// Reconstruct the active branch from Pi's own tool results. Do not duplicate the tool payloads.
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";
import type { SessionEntry } from "../../core/session-manager.ts";
import { CODEMODE_TOOL_NAME } from "../codemode/tool.ts";
import { TOOL_SEARCH_TOOL_NAME } from "../tool-search/tool.ts";
import { idSchema } from "./library.ts";

export const EXPERIENCE_TOOL = "experience";
export const NOTE = "experience-note";
export const START = "experience-start";
export const noteText = Type.String({ minLength: 3, maxLength: 300, pattern: "^[^\\x00-\\x1f\\x7f-\\x9f]+$" });
const toolName = /^[a-zA-Z0-9_.:-]{1,128}$/;

const noteSchema = Type.Object({
	scope: Type.String(),
	kind: Type.Union([Type.Literal("read"), Type.Literal("record"), Type.Literal("failed"), Type.Literal("outcome")]),
	id: Type.Optional(idSchema),
	evidence: Type.Optional(noteText),
	next: Type.Optional(noteText),
	tools: Type.Array(Type.String({ pattern: toolName.source }), { maxItems: 12 }),
	sources: Type.Array(Type.String({ pattern: "^[a-zA-Z0-9_.-]{1,128}$" }), { maxItems: 12 }),
});
const validateNote = Compile(noteSchema);
export type Note = Static<typeof noteSchema>;

export function latestNote(
	entries: SessionEntry[],
	scope: string,
	kind: "record" | "execution" | "outcome",
	id?: string,
): Note | undefined {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type !== "custom" || entry.customType !== NOTE || !validateNote.Check(entry.data)) continue;
		const note = entry.data;
		if (note.scope !== scope || (id && note.id !== id) || note.kind === "read") continue;
		if (note.kind === kind || (kind === "execution" && note.kind !== "outcome")) return note;
	}
	return undefined;
}

interface Segment {
	tools: string[];
	sources: string[];
}

export interface Run extends Segment {
	checkpoint?: Note;
	beforeFailure?: Segment;
	failure?: { name: string; source?: string };
	opened?: string;
	reported: boolean;
}

/** The steps a retrospective save can keep: the run itself, or the clean part before an interruption or a checkpoint. */
export function savedSegment(run: Run, previous: boolean): Segment | undefined {
	// A checkpoint that already became a procedure cannot vote on reuse again.
	const checkpoint = run.checkpoint?.id ? undefined : run.checkpoint;
	return previous && run.tools.length < 2 ? (run.beforeFailure ?? checkpoint) : run;
}

// A script can return normally after an MCP error. Incomplete records cannot establish a clean run.
export function failedTool(message: ToolResultMessage): string | undefined {
	const nested = message.nestedCalls;
	const problem = nested?.calls.find((call) => call.status !== "ok");
	if (problem) return problem.name;
	if (message.isError || (nested && !nested.complete)) return message.toolName;
	return undefined;
}

function breakStreak(run: Run, name: string, source?: string): void {
	if (run.tools.length >= 2) run.beforeFailure = { tools: run.tools, sources: run.sources };
	run.tools = [];
	run.sources = [];
	run.failure = { name: toolName.test(name) ? name : "tool", source };
}

// Only a user request can start a run. Save a previous one on request, never by merging two prompts.
export function recentRun(
	entries: SessionEntry[],
	scope: string,
	target: "current" | "previous" | "latest" = "current",
): Run {
	const run: Run = { tools: [], sources: [], reported: false };
	const end = target === "previous" ? entries.findLastIndex(isUser) : entries.length;
	let start = end - 1;
	while (start >= 0 && !isUser(entries[start])) start--;
	if (start < 0) return run;

	// A Pi command can start a model run without a user message. Never mix it or another scope into this one.
	let marker = start - 1;
	while (marker >= 0 && !isStart(entries[marker]) && !isUser(entries[marker])) marker--;
	const origin = entries[marker];
	if (origin?.type !== "custom" || origin.data !== scope) return run;

	// Compare shell commands only during reconstruction. Repeated observations and waits take no extra slots.
	const commands = new Map<string, string>();
	let lastCommand: string | undefined;
	function addStep(entryId: string, name: string, command?: string): void {
		if (name === TOOL_SEARCH_TOOL_NAME || name === EXPERIENCE_TOOL || name === CODEMODE_TOOL_NAME) return;
		if (command && /^\s*(?:sleep|Start-Sleep)\b/i.test(command)) return;
		if (!toolName.test(name)) name = "tool";
		if (run.tools.at(-1) === name && lastCommand === command) {
			run.sources[run.sources.length - 1] = entryId;
			return;
		}
		lastCommand = command;
		run.tools.push(name);
		run.sources.push(entryId);
		if (run.tools.length > 12) {
			run.tools.shift();
			run.sources.shift();
		}
	}

	for (let i = start + 1; i < end; i++) {
		const entry = entries[i];
		if (isStart(entry)) {
			if (target === "current") return { tools: [], sources: [], reported: false };
			break;
		}
		if (entry.type === "custom" && entry.customType === NOTE && validateNote.Check(entry.data)) {
			const note = entry.data;
			if (note.scope !== scope || note.kind === "outcome") continue;
			if (note.kind === "read" && note.id === run.opened) continue;
			if (note.kind === "record") run.checkpoint = note;
			run.opened = note.kind === "read" ? note.id : undefined;
			if (note.kind !== "read") run.reported = true;
			run.tools = [];
			run.sources = [];
			run.failure = undefined;
			run.beforeFailure = undefined;
		}
		if (entry.type !== "message") continue;
		const message = entry.message;
		if (message.role === "assistant") {
			if (message.stopReason === "aborted" || message.stopReason === "error") breakStreak(run, message.stopReason);
			commands.clear();
			for (const block of message.content) {
				if (block.type !== "toolCall") continue;
				const command = shellCommand(block.name, block.arguments.command);
				if (command) commands.set(block.id, command);
			}
			continue;
		}
		if (message.role !== "toolResult" || message.toolName === EXPERIENCE_TOOL) continue;

		const problem = failedTool(message);
		if (problem) {
			breakStreak(run, problem, entry.id);
		} else if (message.nestedCalls) {
			for (const call of message.nestedCalls.calls) {
				addStep(entry.id, call.name, shellCommand(call.name, call.arguments?.command));
			}
		} else {
			addStep(entry.id, message.toolName, commands.get(message.toolCallId));
		}
	}
	return run;
}

function isUser(entry: SessionEntry): boolean {
	return entry.type === "message" && entry.message.role === "user";
}

function isStart(entry: SessionEntry): boolean {
	return entry.type === "custom" && entry.customType === START;
}

function shellCommand(tool: string, command: unknown): string | undefined {
	return (tool === "bash" || tool === "powershell") && typeof command === "string" ? command : undefined;
}
