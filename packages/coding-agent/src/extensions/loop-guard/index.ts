// Stops agents that repeat a tool call without progress or run past the tool call budgets, and lets the user steer.
import type { ExtensionAPI, ExtensionContext, ToolCallEventResult } from "../../core/extensions/types.ts";
import { SETTINGS_DEFAULTS } from "../../core/settings-defaults.ts";
import { type AskCause, LoopGuard, type LoopGuardLimits } from "./guard.ts";

type UserChoice = { kind: "continue" } | { kind: "stop" } | { kind: "guidance"; text: string };

const GIVE_GUIDANCE = "Give guidance";
const LET_CONTINUE = "Let it continue";
const STOP = "Stop";

export default function loopGuardExtension(pi: ExtensionAPI) {
	let guard: LoopGuard | undefined;
	// Set when the user stopped the agent: further calls of the same run are refused without asking again.
	let halted = false;
	// Dialogs run one at a time, so parallel calls do not stack questions.
	let dialogTail: Promise<unknown> = Promise.resolve();

	pi.on("session_start", () => {
		const settings = pi.getSettings().loopGuard;
		const defaults = SETTINGS_DEFAULTS.loopGuard;
		guard = (settings?.enabled ?? defaults.enabled) ? new LoopGuard(readLimits(settings)) : undefined;
		halted = false;
	});

	pi.on("agent_start", () => {
		guard?.startRun();
		halted = false;
	});

	pi.on("tool_execution_end", (event) => {
		if (!event.parentToolCallId) guard?.endScope(event.toolCallId);
	});

	pi.on("tool_result", (event) => {
		guard?.record(event.toolCallId, event.content);
	});

	pi.on("tool_call", async (event, ctx): Promise<ToolCallEventResult | undefined> => {
		if (!guard) return undefined;
		if (halted) return stopResult("The user stopped the agent.", event.parentToolCallId, ctx);

		const verdict = guard.check(event.toolCallId, event.toolName, event.input, event.parentToolCallId);
		if (verdict.kind === "allow") return undefined;
		if (verdict.kind === "warn") return { block: true, reason: verdict.reason };

		const choice = await enqueue(() => askUser(ctx, verdict.summary, verdict.cause));
		guard.forgive(verdict.cause, event.parentToolCallId);
		switch (choice.kind) {
			case "continue":
				return undefined;
			case "guidance":
				return {
					block: true,
					reason: `The user interrupted: ${choice.text}\nFollow this guidance instead of repeating what you were doing.`,
				};
			case "stop":
				halted = true;
				return stopResult("The user stopped the agent.", event.parentToolCallId, ctx);
		}
	});

	function enqueue<T>(run: () => Promise<T>): Promise<T> {
		const next = dialogTail.then(run, run);
		dialogTail = next.catch(() => undefined);
		return next;
	}
}

function readLimits(settings: ReturnType<ExtensionAPI["getSettings"]>["loopGuard"]): LoopGuardLimits {
	const defaults = SETTINGS_DEFAULTS.loopGuard;
	return {
		repeatLimit: settings?.repeatLimit ?? defaults.repeatLimit,
		callsPerPrompt: settings?.callsPerPrompt ?? defaults.callsPerPrompt,
		callsPerScript: settings?.callsPerScript ?? defaults.callsPerScript,
	};
}

/** Ask the user how to proceed. Without a UI the agent stops: nobody can answer. */
async function askUser(ctx: ExtensionContext, summary: string, cause: AskCause): Promise<UserChoice> {
	if (!ctx.hasUI) return { kind: "stop" };
	const detail = cause === "repeat" ? "It is not making progress." : "It may be stuck in a loop.";
	const options = ctx.signal ? { signal: ctx.signal } : undefined;
	const choice = await ctx.ui.select(`${summary} ${detail}`, [GIVE_GUIDANCE, LET_CONTINUE, STOP], options);
	if (choice === LET_CONTINUE) return { kind: "continue" };
	if (choice !== GIVE_GUIDANCE) return { kind: "stop" };
	const text = (await ctx.ui.input("Guidance for the agent", "What should it do instead?", options))?.trim();
	return text ? { kind: "guidance", text } : { kind: "stop" };
}

/** Block the call and end the run. A call a script made cannot end the run by itself, so abort it. */
function stopResult(reason: string, parentToolCallId: string | undefined, ctx: ExtensionContext): ToolCallEventResult {
	if (parentToolCallId) {
		ctx.abort();
		return { block: true, reason };
	}
	return { block: true, reason, terminate: true };
}
