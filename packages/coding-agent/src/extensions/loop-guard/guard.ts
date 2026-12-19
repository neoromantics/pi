// Detects tool calls that make no progress (the same call with the same result) and runaway call counts.
import { createHash } from "node:crypto";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";

export interface LoopGuardLimits {
	/** The Nth identical call with an identical result is blocked with advice. */
	repeatLimit: number;
	/** Tool calls the model makes for one prompt before the user is asked. */
	callsPerPrompt: number;
	/** Tool calls one codemode script makes before the user is asked. */
	callsPerScript: number;
}

/** What to do with a tool call. */
export type GuardVerdict =
	| { kind: "allow" }
	| { kind: "warn"; reason: string }
	| { kind: "ask"; cause: AskCause; summary: string };

export type AskCause = "repeat" | "prompt-budget" | "script-budget";

/** The scope of calls the model makes itself. Calls a script makes use the script's tool call id. */
const TOP_LEVEL = "";

/** An ask comes this many calls after the advice at `repeatLimit`, once the agent ignored it. */
const ASK_AFTER_ADVICE = 2;

interface CallSignature {
	toolName: string;
	input: Record<string, unknown>;
}

interface Scope {
	signature: CallSignature | undefined;
	/** Calls with this signature since the last change of result, counting blocked ones. */
	repeat: number;
	result: string | undefined;
	calls: number;
}

interface PendingCall {
	scope: string;
	signature: CallSignature;
}

/** Tracks repeated calls and call counts. Pure state: the extension decides how to tell the model and the user. */
export class LoopGuard {
	private readonly limits: LoopGuardLimits;
	private readonly scopes = new Map<string, Scope>();
	private readonly pending = new Map<string, PendingCall>();

	constructor(limits: LoopGuardLimits) {
		this.limits = limits;
	}

	/** Forget everything counted for the previous prompt. */
	startRun(): void {
		this.scopes.clear();
		this.pending.clear();
	}

	/** Forget a script's counts when it ends. */
	endScope(toolCallId: string): void {
		this.scopes.delete(toolCallId);
	}

	/** Judge a call before it runs. `parentToolCallId` is set for calls a codemode script makes. */
	check(
		toolCallId: string,
		toolName: string,
		input: Record<string, unknown>,
		parentToolCallId: string | undefined,
	): GuardVerdict {
		const scopeId = parentToolCallId ?? TOP_LEVEL;
		const scope = this.scope(scopeId);

		scope.calls++;
		if (scopeId === TOP_LEVEL && scope.calls > this.limits.callsPerPrompt) {
			return {
				kind: "ask",
				cause: "prompt-budget",
				summary: `The agent has made ${this.limits.callsPerPrompt} tool calls for this prompt.`,
			};
		}
		if (scopeId !== TOP_LEVEL && scope.calls > this.limits.callsPerScript) {
			return {
				kind: "ask",
				cause: "script-budget",
				summary: `A codemode script has made ${this.limits.callsPerScript} tool calls.`,
			};
		}

		if (scope.signature && scope.signature.toolName === toolName && sameValue(scope.signature.input, input)) {
			scope.repeat++;
		} else {
			scope.signature = { toolName, input };
			scope.repeat = 1;
			scope.result = undefined;
		}

		if (scope.repeat >= this.limits.repeatLimit + ASK_AFTER_ADVICE) {
			return {
				kind: "ask",
				cause: "repeat",
				summary: `The agent called ${toolName} ${scope.repeat} times with the same arguments and got the same result.`,
			};
		}
		if (scope.repeat >= this.limits.repeatLimit) {
			return { kind: "warn", reason: repeatAdvice(toolName, scope.repeat) };
		}

		this.pending.set(toolCallId, { scope: scopeId, signature: scope.signature });
		return { kind: "allow" };
	}

	/** Record the result of an allowed call. A result that differs from the last one is progress and resets the count. */
	record(toolCallId: string, content: readonly (TextContent | ImageContent)[]): void {
		const call = this.pending.get(toolCallId);
		if (!call) return;
		this.pending.delete(toolCallId);
		const scope = this.scopes.get(call.scope);
		// Another call came in between, so this result says nothing about the current streak.
		if (!scope || scope.signature !== call.signature) return;

		const fingerprint = fingerprintContent(content);
		if (scope.result !== undefined && scope.result !== fingerprint) scope.repeat = 1;
		scope.result = fingerprint;
	}

	/** The user chose to continue or gave guidance: count again from here. */
	forgive(cause: AskCause, parentToolCallId: string | undefined): void {
		const scope = this.scope(parentToolCallId ?? TOP_LEVEL);
		scope.signature = undefined;
		scope.repeat = 0;
		scope.result = undefined;
		if (cause !== "repeat") scope.calls = 0;
	}

	private scope(id: string): Scope {
		let scope = this.scopes.get(id);
		if (!scope) {
			scope = { signature: undefined, repeat: 0, result: undefined, calls: 0 };
			this.scopes.set(id, scope);
		}
		return scope;
	}
}

// Advice for tools where an alternative is known. Matched against the end of the tool name.
const REPEAT_HINTS: ReadonlyArray<readonly [suffix: string, hint: string]> = [
	[
		"get_window_state",
		"Act with run_steps (use wait_for/expect to wait for a change) or check a condition with verify_state instead of re-reading the window.",
	],
	["get_browser_state", "Act, then use run_steps with expect or verify_state instead of re-reading the page."],
	["get_desktop_state", "Act, then use run_steps with expect or verify_state instead of re-reading the screen."],
	["list_windows", "The window list has not changed. Act on a window you already have."],
	["list_apps", "The app list has not changed. Act on an app you already have."],
];

function repeatAdvice(toolName: string, repeat: number): string {
	const hint = REPEAT_HINTS.find(([suffix]) => toolName.endsWith(suffix))?.[1];
	return [
		`Blocked: ${toolName} was called ${repeat} times with the same arguments and returned the same result each time, so calling it again will not make progress.`,
		hint ?? "Change your approach: use different arguments, a different tool, or a different step.",
		"If you are stuck, stop and tell the user what you tried and what you need.",
	].join(" ");
}

/** Compare JSON-like values field by field. */
function sameValue(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
	if (Array.isArray(a) || Array.isArray(b)) {
		return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
	}
	const left = a as Record<string, unknown>;
	const right = b as Record<string, unknown>;
	const keys = Object.keys(left);
	return (
		keys.length === Object.keys(right).length &&
		keys.every((k) => Object.hasOwn(right, k) && sameValue(left[k], right[k]))
	);
}

/** One string for a result: its text, and a hash for each image so a screenshot that changed counts as a change. */
function fingerprintContent(content: readonly (TextContent | ImageContent)[]): string {
	return content
		.map((block) =>
			block.type === "text"
				? block.text
				: `image:${block.mimeType}:${createHash("sha256").update(block.data).digest("base64")}`,
		)
		.join("\u0000");
}
