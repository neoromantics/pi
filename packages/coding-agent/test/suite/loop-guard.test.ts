import { fauxAssistantMessage, fauxToolCall, type TextContent } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import type { ExtensionAPI, ToolDefinition } from "../../src/core/extensions/types.ts";
import { createCodemodeExtension } from "../../src/extensions/codemode/index.ts";
import { LoopGuard, type LoopGuardLimits } from "../../src/extensions/loop-guard/guard.ts";
import loopGuardExtension from "../../src/extensions/loop-guard/index.ts";
import { createHarness, createTestUiContext, getToolResult, type Harness } from "./harness.ts";

const limits: LoopGuardLimits = { repeatLimit: 3, callsPerPrompt: 30, callsPerScript: 20 };
const text = (value: string): TextContent[] => [{ type: "text", text: value }];

function run(guard: LoopGuard, id: string, result: string, parent?: string) {
	const verdict = guard.check(id, "get_window_state", { pid: 1, query: "AXWindow" }, parent);
	if (verdict.kind === "allow") guard.record(id, text(result));
	return verdict;
}

describe("LoopGuard", () => {
	it("advises on the Nth identical call with an identical result, then asks", () => {
		const guard = new LoopGuard(limits);
		expect(run(guard, "1", "same").kind).toBe("allow");
		expect(run(guard, "2", "same").kind).toBe("allow");
		const warn = run(guard, "3", "same");
		expect(warn.kind).toBe("warn");
		if (warn.kind === "warn") expect(warn.reason).toContain("run_steps");
		expect(run(guard, "4", "same").kind).toBe("warn");
		const ask = run(guard, "5", "same");
		expect(ask).toMatchObject({ kind: "ask", cause: "repeat" });
	});

	it("treats a changed result as progress", () => {
		const guard = new LoopGuard(limits);
		for (let i = 0; i < 20; i++) expect(run(guard, String(i), `loading ${i}`).kind).toBe("allow");
	});

	it("restarts the count after a different call", () => {
		const guard = new LoopGuard(limits);
		run(guard, "1", "same");
		run(guard, "2", "same");
		guard.check("3", "click", { x: 1 }, undefined);
		expect(run(guard, "4", "same").kind).toBe("allow");
		expect(run(guard, "5", "same").kind).toBe("allow");
	});

	it("does not count blocked calls as results", () => {
		const guard = new LoopGuard(limits);
		run(guard, "1", "same");
		run(guard, "2", "same");
		expect(run(guard, "3", "same").kind).toBe("warn");
		// A result for a blocked call would look like a change and reset the count.
		guard.record("3", text("Blocked: ..."));
		expect(run(guard, "4", "same").kind).toBe("warn");
	});

	it("counts again after the user continues", () => {
		const guard = new LoopGuard(limits);
		for (let i = 1; i <= 4; i++) run(guard, String(i), "same");
		expect(run(guard, "5", "same").kind).toBe("ask");
		guard.forgive("repeat", undefined);
		expect(run(guard, "6", "same").kind).toBe("allow");
	});

	it("asks past the call budget for a prompt, not for calls a script makes", () => {
		const guard = new LoopGuard({ ...limits, callsPerPrompt: 3 });
		for (let i = 0; i < 3; i++) expect(guard.check(`t${i}`, "tool", { i }, undefined).kind).toBe("allow");
		for (let i = 0; i < 10; i++) expect(guard.check(`n${i}`, "tool", { i }, "script").kind).toBe("allow");
		expect(guard.check("t3", "tool", { i: 3 }, undefined)).toMatchObject({ kind: "ask", cause: "prompt-budget" });
		guard.forgive("prompt-budget", undefined);
		expect(guard.check("t4", "tool", { i: 4 }, undefined).kind).toBe("allow");
	});

	it("asks past the call budget of one script", () => {
		const guard = new LoopGuard({ ...limits, callsPerScript: 3 });
		for (let i = 0; i < 3; i++) expect(guard.check(`n${i}`, "tool", { i }, "script").kind).toBe("allow");
		expect(guard.check("n3", "tool", { i: 3 }, "script")).toMatchObject({ kind: "ask", cause: "script-budget" });
		expect(guard.check("m0", "tool", { i: 0 }, "other").kind).toBe("allow");
	});

	it("tells a changed screenshot from an unchanged one", () => {
		const guard = new LoopGuard(limits);
		const shot = (data: string) => [{ type: "image" as const, data, mimeType: "image/png" }];
		for (let i = 0; i < 6; i++) {
			guard.check(String(i), "zoom", {}, undefined);
			guard.record(String(i), shot(`frame-${i}`));
		}
		expect(guard.check("6", "zoom", {}, undefined).kind).toBe("allow");
	});
});

describe("loop-guard extension", () => {
	const harnesses: Harness[] = [];

	afterEach(() => {
		while (harnesses.length > 0) harnesses.pop()?.cleanup();
	});

	function statusTool(counter: { reads: number }, result: () => string): ToolDefinition {
		return {
			name: "mcp__cua_driver__get_window_state",
			label: "get_window_state",
			description: "Read a window",
			parameters: Type.Object({}, { additionalProperties: true }),
			exposure: "codemode",
			namespace: { name: "mcp__cua_driver" },
			async execute() {
				counter.reads++;
				return { content: text(result()), details: {} };
			},
		};
	}

	it("blocks a codemode script that polls an unchanged read", async () => {
		const counter = { reads: 0 };
		const mock = (pi: ExtensionAPI) => pi.registerTool(statusTool(counter, () => "same"));
		const harness = await createHarness({
			initialActiveToolNames: ["read", "codemode"],
			extensionFactories: [createCodemodeExtension(), mock, loopGuardExtension],
		});
		harnesses.push(harness);
		await harness.session.bindExtensions({ mode: "print" });

		harness.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code: `for (let i = 0; i < 30; i++) await tools.mcp__cua_driver__get_window_state({ pid: 1 });`,
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Stopped."),
		]);
		await harness.session.prompt("poll");

		expect(counter.reads).toBe(2);
		expect(getToolResult(harness, "codemode").isError).toBe(true);
	});

	it("lets a script poll while the result changes", async () => {
		const counter = { reads: 0 };
		const mock = (pi: ExtensionAPI) => pi.registerTool(statusTool(counter, () => `state ${counter.reads}`));
		const harness = await createHarness({
			initialActiveToolNames: ["read", "codemode"],
			extensionFactories: [createCodemodeExtension(), mock, loopGuardExtension],
		});
		harnesses.push(harness);
		await harness.session.bindExtensions({ mode: "print" });

		harness.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code: `for (let i = 0; i < 10; i++) await tools.mcp__cua_driver__get_window_state({ pid: 1 });`,
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Done."),
		]);
		await harness.session.prompt("poll");

		expect(counter.reads).toBe(10);
		expect(getToolResult(harness, "codemode").isError).toBe(false);
	});

	it("catches the same loop across turns and passes the user's guidance to the model", async () => {
		const counter = { reads: 0 };
		const prompts: string[] = [];
		const mock = (pi: ExtensionAPI) => pi.registerTool({ ...statusTool(counter, () => "same"), exposure: "direct" });
		const harness = await createHarness({
			initialActiveToolNames: ["mcp__cua_driver__get_window_state"],
			extensionFactories: [mock, loopGuardExtension],
		});
		harnesses.push(harness);
		await harness.session.bindExtensions({
			mode: "tui",
			uiContext: createTestUiContext({
				select: async (title) => {
					prompts.push(title);
					return "Give guidance";
				},
				input: async () => "Click Next instead",
			}),
		});

		const call = () =>
			fauxAssistantMessage([fauxToolCall("mcp__cua_driver__get_window_state", {})], { stopReason: "toolUse" });
		harness.setResponses([call(), call(), call(), call(), call(), fauxAssistantMessage("Clicking Next.")]);
		await harness.session.prompt("go");

		expect(counter.reads).toBe(2);
		expect(prompts).toHaveLength(1);
		expect(prompts[0]).toContain("5 times");
		const results = harness.session.messages.filter((m) => m.role === "toolResult");
		const last = results.at(-1);
		const lastText = last?.content.map((c) => (c.type === "text" ? c.text : "")).join("") ?? "";
		expect(lastText).toContain("Click Next instead");
	});

	it("ends the run when the user stops it", async () => {
		const counter = { reads: 0 };
		const mock = (pi: ExtensionAPI) => pi.registerTool({ ...statusTool(counter, () => "same"), exposure: "direct" });
		const harness = await createHarness({
			initialActiveToolNames: ["mcp__cua_driver__get_window_state"],
			extensionFactories: [mock, loopGuardExtension],
		});
		harnesses.push(harness);
		await harness.session.bindExtensions({
			mode: "tui",
			uiContext: createTestUiContext({ select: async () => "Stop" }),
		});

		const call = () =>
			fauxAssistantMessage([fauxToolCall("mcp__cua_driver__get_window_state", {})], { stopReason: "toolUse" });
		harness.setResponses([call(), call(), call(), call(), call(), fauxAssistantMessage("should not run")]);
		await harness.session.prompt("go");

		expect(harness.getPendingResponseCount()).toBe(1);
	});

	it("stops without a UI, where nobody can answer", async () => {
		const counter = { reads: 0 };
		const mock = (pi: ExtensionAPI) => pi.registerTool({ ...statusTool(counter, () => "same"), exposure: "direct" });
		const harness = await createHarness({
			initialActiveToolNames: ["mcp__cua_driver__get_window_state"],
			extensionFactories: [mock, loopGuardExtension],
		});
		harnesses.push(harness);
		await harness.session.bindExtensions({ mode: "print" });

		const call = () =>
			fauxAssistantMessage([fauxToolCall("mcp__cua_driver__get_window_state", {})], { stopReason: "toolUse" });
		harness.setResponses([call(), call(), call(), call(), call(), fauxAssistantMessage("should not run")]);
		await harness.session.prompt("go");

		expect(harness.getPendingResponseCount()).toBe(1);
	});

	it("does nothing when disabled in settings", async () => {
		const counter = { reads: 0 };
		const mock = (pi: ExtensionAPI) => pi.registerTool({ ...statusTool(counter, () => "same"), exposure: "direct" });
		const harness = await createHarness({
			settings: { loopGuard: { enabled: false } },
			initialActiveToolNames: ["mcp__cua_driver__get_window_state"],
			extensionFactories: [mock, loopGuardExtension],
		});
		harnesses.push(harness);
		await harness.session.bindExtensions({ mode: "print" });

		const call = () =>
			fauxAssistantMessage([fauxToolCall("mcp__cua_driver__get_window_state", {})], { stopReason: "toolUse" });
		harness.setResponses([call(), call(), call(), call(), call(), fauxAssistantMessage("done")]);
		await harness.session.prompt("go");

		expect(counter.reads).toBe(5);
	});
});
