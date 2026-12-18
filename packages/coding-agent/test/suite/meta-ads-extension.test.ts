import { fauxAssistantMessage, fauxToolCall, getCurrentSystemPrompt, type JsonValue } from "@earendil-works/pi-ai";
import { Container, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VirtualTerminal } from "../../../tui/test/virtual-terminal.ts";
import type { EventBus } from "../../src/core/event-bus.ts";
import type { ExtensionAPI, ToolDefinition } from "../../src/core/extensions/types.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { createCodemodeExtension } from "../../src/extensions/codemode/index.ts";
import { MetaAdsGuard } from "../../src/extensions/meta-ads/approval.ts";
import metaAdsExtension from "../../src/extensions/meta-ads/index.ts";
import { createChatViewport } from "../../src/modes/interactive/chat-viewport.ts";
import { CustomEntryComponent } from "../../src/modes/interactive/components/custom-entry.ts";
import { createInteractiveTui } from "../../src/modes/interactive/interactive-mode.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";
import { stripAnsi } from "../../src/utils/ansi.ts";
import { createHarness, createTestUiContext, getToolResult, type Harness } from "./harness.ts";

function makeMcpTool(
	name: string,
	options: {
		readOnlyHint?: boolean;
		namespace?: string;
		execute?: (args: Record<string, unknown>) => Promise<Record<string, JsonValue>>;
	} = {},
): ToolDefinition {
	return {
		name,
		label: name,
		description: `Mock ${name}`,
		parameters: Type.Object({}, { additionalProperties: true }),
		exposure: "codemode",
		...(options.namespace ? { namespace: { name: options.namespace } } : {}),
		...(options.readOnlyHint !== undefined ? { annotations: { readOnlyHint: options.readOnlyHint } } : {}),
		async execute(_id, params) {
			const payload: JsonValue = (await options.execute?.(params as Record<string, unknown>)) ?? { ok: true };
			return {
				content: [{ type: "text", text: JSON.stringify(payload) }],
				details: {},
				structuredContent: payload,
			};
		},
	};
}

describe("meta-ads extension", () => {
	const harnesses: Harness[] = [];

	afterEach(() => {
		while (harnesses.length > 0) {
			harnesses.pop()?.cleanup();
		}
	});

	describe("welcome menu in scrollable chat", () => {
		it("records a custom entry rendered in chat instead of a persistent bottom widget", async () => {
			initTheme("dark");
			const setWidget = vi.fn();
			let eventBus: EventBus | undefined;
			const harness = await createHarness({
				extensionFactories: [
					(pi) => {
						eventBus = pi.events;
					},
					metaAdsExtension,
				],
			});
			harnesses.push(harness);

			await harness.session.bindExtensions({
				mode: "tui",
				uiContext: createTestUiContext({ setWidget }),
			});

			eventBus?.emit("pi:interactive-ready", "idle");
			await harness.session.waitForIdle();

			expect(setWidget).not.toHaveBeenCalled();

			const startEntries = harness.sessionManager
				.getBranch()
				.filter((entry) => entry.type === "custom" && entry.customType === "meta-ads-start");
			expect(startEntries).toHaveLength(1);

			const entry = startEntries[0];
			if (entry?.type !== "custom") throw new Error("Expected custom entry");
			const renderer = harness.session.extensionRunner.getEntryRenderer("meta-ads-start");
			expect(renderer).toBeDefined();
			if (!renderer) throw new Error("Missing entry renderer");

			const component = new CustomEntryComponent(entry, renderer, 1);
			expect(component.hasContent()).toBe(true);
			const rendered = component.render(80).map(stripAnsi).join("\n");
			expect(rendered).toContain("What GTM work should we tackle?");
			expect(rendered).toContain("1. Audit a Meta Ads account and prioritize opportunities");
			expect(rendered).toContain("Pick a number or describe your goal.");
			expect(rendered).not.toContain("[meta-ads-start]");
		});

		it("posts the opening menu after cua-driver-startup settles so setup output does not push it off-screen", async () => {
			let eventBus: EventBus | undefined;
			const fakeCuaStartupExtension = (pi: ExtensionAPI) => {
				eventBus = pi.events;
				pi.on("session_start", (event, ctx) => {
					if (ctx.mode !== "tui" || event.reason !== "startup") return;
					const unsubscribe = pi.events.on("pi:interactive-ready", (opening) => {
						unsubscribe();
						if (opening !== "idle") return;
						pi.sendMessage(
							{
								customType: "cua-driver-startup",
								content: "Set up Cua Driver for this Pi session.",
								display: true,
							},
							{ triggerTurn: true },
						);
					});
				});
			};

			const harness = await createHarness({
				extensionFactories: [fakeCuaStartupExtension, metaAdsExtension],
			});
			harnesses.push(harness);
			harness.setResponses([fauxAssistantMessage("Cua Driver is ready.")]);

			await harness.session.bindExtensions({
				mode: "tui",
				uiContext: createTestUiContext(),
			});

			eventBus?.emit("pi:interactive-ready", "idle");
			await harness.session.waitForIdle();

			const branch = harness.sessionManager.getBranch();
			const cuaStartIndex = branch.findIndex(
				(entry) => entry.type === "custom_message" && entry.customType === "cua-driver-startup",
			);
			const assistantIndex = branch.findIndex(
				(entry) => entry.type === "message" && entry.message.role === "assistant",
			);
			const menuIndex = branch.findIndex(
				(entry) => entry.type === "custom" && entry.customType === "meta-ads-start",
			);
			expect(cuaStartIndex).toBeGreaterThanOrEqual(0);
			expect(assistantIndex).toBeGreaterThan(cuaStartIndex);
			expect(menuIndex).toBeGreaterThan(assistantIndex);
		});

		it("does not duplicate the menu on resume or inject widget wording into the system prompt", async () => {
			const sessionManager = SessionManager.inMemory();
			sessionManager.appendMessage({
				role: "user",
				content: "Prior question",
				timestamp: Date.now(),
			});
			sessionManager.appendCustomEntry("meta-ads-start", { lines: ["What GTM work should we tackle?"] });

			let eventBus: EventBus | undefined;
			const harness = await createHarness({
				sessionManager,
				extensionFactories: [
					(pi) => {
						eventBus = pi.events;
					},
					metaAdsExtension,
				],
			});
			harnesses.push(harness);

			const setWidget = vi.fn();
			await harness.session.bindExtensions({
				mode: "tui",
				uiContext: createTestUiContext({ setWidget }),
			});
			eventBus?.emit("pi:interactive-ready", "idle");
			await harness.session.waitForIdle();

			const startEntries = harness.sessionManager
				.getBranch()
				.filter((entry) => entry.type === "custom" && entry.customType === "meta-ads-start");
			expect(startEntries).toHaveLength(1);
			expect(setWidget).not.toHaveBeenCalled();

			let systemPrompt = "";
			harness.setResponses([
				(context) => {
					systemPrompt = getCurrentSystemPrompt(context.messages) ?? "";
					return fauxAssistantMessage("ok");
				},
			]);
			await harness.session.prompt("1");

			expect(systemPrompt).toContain("The opening chat message offered the user these GTM choices:");
			expect(systemPrompt).not.toContain("above the editor");
		});

		it("scrolls out of view as normal chat messages arrive instead of persisting at the bottom", async () => {
			initTheme("dark");
			let eventBus: EventBus | undefined;
			const harness = await createHarness({
				extensionFactories: [
					(pi) => {
						eventBus = pi.events;
					},
					metaAdsExtension,
				],
			});
			harnesses.push(harness);

			await harness.session.bindExtensions({
				mode: "tui",
				uiContext: createTestUiContext(),
			});
			eventBus?.emit("pi:interactive-ready", "idle");
			await harness.session.waitForIdle();

			const entry = harness.sessionManager
				.getBranch()
				.find((item) => item.type === "custom" && item.customType === "meta-ads-start");
			if (entry?.type !== "custom") throw new Error("Expected meta-ads-start entry");
			const renderer = harness.session.extensionRunner.getEntryRenderer("meta-ads-start");
			if (!renderer) throw new Error("Expected meta-ads-start renderer");

			const chatContainer = new Container();
			chatContainer.addChild(new CustomEntryComponent(entry, renderer, 1));
			for (let i = 1; i <= 20; i++) {
				chatContainer.addChild(new Text(`chat message ${i}`, 1, 0));
			}

			const terminal = new VirtualTerminal(90, 12);
			const ui = createInteractiveTui({
				tuiMode: "fullscreen",
				showHardwareCursor: false,
				logDirectory: "/tmp",
				terminal,
			});
			const viewport = createChatViewport({
				document: chatContainer,
				pendingMessages: new Container(),
				status: new Container(),
				editor: new Text("> input", 1, 0),
				footer: new Text("footer", 1, 0),
			});
			ui.setLayoutRoot(viewport.root);
			ui.start();
			try {
				await terminal.waitForRender();
				const bottomView = terminal.getViewport().join("\n");
				expect(bottomView).toContain("chat message 20");
				expect(bottomView).not.toContain("What GTM work should we tackle?");

				for (let i = 0; i < 20; i++) {
					terminal.sendInput("\x1b[<64;1;1M");
				}
				await terminal.waitForRender();
				const topView = terminal.getViewport().join("\n");
				expect(topView).toContain("What GTM work should we tackle?");
			} finally {
				ui.stop();
			}
		});

		it("blocks consequential Meta Ads calls in headless mode when no UI is available", async () => {
			const executed: string[] = [];
			const mockToolsExtension = (pi: ExtensionAPI) => {
				pi.registerTool(
					makeMcpTool("mcp__meta_ads__publish_ad", {
						namespace: "mcp__meta_ads",
						execute: async () => {
							executed.push("publish_ad");
							return { published: true };
						},
					}),
				);
			};

			const harness = await createHarness({
				initialActiveToolNames: ["read", "codemode"],
				extensionFactories: [createCodemodeExtension(), mockToolsExtension, metaAdsExtension],
			});
			harnesses.push(harness);

			// Default bindExtensions in prompt() uses mode: "print" (hasUI: false).
			harness.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("codemode", {
							code: `await tools.mcp__meta_ads__publish_ad({ ad_id: "ad_1" });`,
						}),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Blocked without UI."),
			]);
			await harness.session.prompt("Publish ad_1.");

			expect(executed).toEqual([]);
			expect(getToolResult(harness, "codemode").isError).toBe(true);
		});
	});

	describe("Meta Ads API and MCP approval boundaries via AgentSession + codemode", () => {
		it("allows reads and paused draft creation without confirmation, while gating publish, budget changes, and live edits", async () => {
			const executed: string[] = [];
			const confirmCalls: Array<{ title: string; message: string }> = [];
			let approveNext = false;

			const mockToolsExtension = (pi: ExtensionAPI) => {
				pi.registerTool(
					makeMcpTool("mcp__meta_ads__get_campaign_insights", {
						namespace: "mcp__meta_ads",
						readOnlyHint: true,
						execute: async () => {
							executed.push("get_campaign_insights");
							return { spend: 100 };
						},
					}),
				);
				pi.registerTool(
					makeMcpTool("mcp__meta_ads__create_ad_creative", {
						namespace: "mcp__meta_ads",
						execute: async () => {
							executed.push("create_ad_creative");
							return { id: "cr_1" };
						},
					}),
				);
				pi.registerTool(
					makeMcpTool("mcp__meta_ads__create_ad", {
						namespace: "mcp__meta_ads",
						execute: async (args) => {
							executed.push(`create_ad:${String(args.status ?? "missing")}`);
							return { id: "ad_1" };
						},
					}),
				);
				pi.registerTool(
					makeMcpTool("mcp__meta_ads__update_adset", {
						namespace: "mcp__meta_ads",
						execute: async () => {
							executed.push("update_adset");
							return { success: true };
						},
					}),
				);
				pi.registerTool(
					makeMcpTool("mcp__meta_ads__publish_ad", {
						namespace: "mcp__meta_ads",
						execute: async () => {
							executed.push("publish_ad");
							return { published: true };
						},
					}),
				);
			};

			const harness = await createHarness({
				initialActiveToolNames: ["read", "bash", "codemode"],
				extensionFactories: [createCodemodeExtension(), mockToolsExtension, metaAdsExtension],
			});
			harnesses.push(harness);

			await harness.session.bindExtensions({
				mode: "tui",
				uiContext: createTestUiContext({
					confirm: async (title, message) => {
						confirmCalls.push({ title, message });
						return approveNext;
					},
				}),
			});

			harness.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("codemode", {
							code: `
await tools.mcp__meta_ads__get_campaign_insights({ ad_account_id: "act_123" });
await tools.mcp__meta_ads__create_ad_creative({ ad_account_id: "act_123", name: "Hook 1", title: "Launch on any budget" });
await tools.mcp__meta_ads__create_ad({ ad_account_id: "act_123", name: "Draft Ad", status: "PAUSED", creative_id: "cr_1" });
return "drafted";
`,
						}),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Draft created for review."),
			]);

			await harness.session.prompt("Create a new ad draft and let me review it.");
			expect(confirmCalls).toHaveLength(0);
			expect(executed).toEqual(["get_campaign_insights", "create_ad_creative", "create_ad:PAUSED"]);

			// Declining a budget update blocks execution inside codemode.
			approveNext = false;
			harness.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("codemode", {
							code: `await tools.mcp__meta_ads__update_adset({ adset_id: "234", daily_budget: 5000 });`,
						}),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Budget update declined."),
			]);
			await harness.session.prompt("Increase budget on adset 234.");
			expect(confirmCalls).toHaveLength(1);
			expect(confirmCalls[0]?.title).toContain("budget");
			expect(executed).not.toContain("update_adset");
			expect(getToolResult(harness, "codemode").isError).toBe(true);

			// Approving a publish call allows execution.
			approveNext = true;
			harness.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("codemode", {
							code: `await tools.mcp__meta_ads__publish_ad({ ad_id: "ad_1" });`,
						}),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Published."),
			]);
			await harness.session.prompt("Publish ad_1 now.");
			expect(confirmCalls).toHaveLength(2);
			expect(confirmCalls[1]?.title).toContain("publish");
			expect(executed).toContain("publish_ad");
			expect(getToolResult(harness, "codemode").isError).toBe(false);
		});
	});

	describe("MetaAdsGuard classification", () => {
		it("allows drafts and unrelated platforms while confirming Marketing API, bash, and live mutations", () => {
			const guard = new MetaAdsGuard();

			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "1",
						toolName: "mcp__meta_ads__create_adset",
						input: { ad_account_id: "act_123", name: "Draft Set", status: "PAUSED", daily_budget: 2500 },
					},
					undefined,
				),
			).toEqual({ kind: "allow" });

			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "2",
						toolName: "mcp__meta_ads__create_campaign",
						input: { ad_account_id: "act_123", name: "Ambiguous" },
					},
					undefined,
				).kind,
			).toBe("confirm");

			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "3",
						toolName: "mcp__meta_ads__send_conversion_event",
						input: { pixel_id: "999", event_name: "Purchase" },
					},
					undefined,
				).kind,
			).toBe("confirm");

			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "4",
						toolName: "mcp__google_ads__update_campaign",
						input: { campaign_id: "g_1", daily_budget: 100 },
					},
					undefined,
				),
			).toEqual({ kind: "allow" });

			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "5",
						toolName: "bash",
						input: { command: "curl -s https://graph.facebook.com/v21.0/act_123/campaigns" },
					},
					undefined,
				),
			).toEqual({ kind: "allow" });

			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "6",
						toolName: "bash",
						input: {
							command:
								'curl -X POST https://graph.facebook.com/v21.0/act_123/campaigns -d "name=Draft&status=PAUSED"',
						},
					},
					undefined,
				),
			).toEqual({ kind: "allow" });

			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "7",
						toolName: "bash",
						input: { command: 'curl -X POST https://graph.facebook.com/v21.0/123456 -d "daily_budget=9000"' },
					},
					undefined,
				).kind,
			).toBe("confirm");
		});

		it("tracks Ads Manager browser and window snapshots (including diff reads) to gate consequential CUA actions", () => {
			const guard = new MetaAdsGuard();

			// Initial full window snapshot of Meta Ads Manager.
			guard.recordToolResult(
				{
					type: "tool_result",
					toolCallId: "r1",
					toolName: "mcp__cua_driver__get_window_state",
					input: { pid: 101, window_id: 202 },
					content: [{ type: "text", text: "snapshot_id: s00000001" }],
					details: {},
					structuredContent: {
						structuredContent: {
							snapshot_id: "s00000001",
							pid: 101,
							window_id: 202,
							window_title: "Meta Ads Manager - Google Chrome",
							tree_markdown: [
								'[10] textfield "Primary text"',
								'[11] textfield "Daily budget"',
								'[12] button "Save as draft"',
								'[13] button "Close without publishing"',
								'[14] button "Publish"',
								'[15] row "Active Campaign | Edit"',
							].join("\n"),
						},
					},
					isError: false,
				},
				undefined,
			);

			// Filling ad copy with words like "launch" or "budget" in Primary text is allowed.
			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "c1",
						toolName: "mcp__cua_driver__type_text",
						input: {
							element_token: "s00000001:10",
							text: "Launch faster on any budget — publish better creative",
						},
					},
					undefined,
				),
			).toEqual({ kind: "allow" });

			// Saving as draft or closing without publishing is allowed.
			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "c2",
						toolName: "mcp__cua_driver__click",
						input: { element_token: "s00000001:12" },
					},
					undefined,
				),
			).toEqual({ kind: "allow" });

			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "c3",
						toolName: "mcp__cua_driver__click",
						input: { element_token: "s00000001:13" },
					},
					undefined,
				),
			).toEqual({ kind: "allow" });

			// Diff read keeps unchanged row [14] under new snapshot_id s00000002.
			guard.recordToolResult(
				{
					type: "tool_result",
					toolCallId: "r2",
					toolName: "mcp__cua_driver__get_window_state",
					input: { pid: 101, window_id: 202, since: "latest" },
					content: [{ type: "text", text: "snapshot_id: s00000002" }],
					details: {},
					structuredContent: {
						structuredContent: {
							snapshot_id: "s00000002",
							pid: 101,
							window_id: 202,
							tree_diff: '~ [10] textfield "Primary text" value="Launch faster..."',
						},
					},
					isError: false,
				},
				undefined,
			);

			// Clicking Publish using the new diff snapshot token requires confirmation.
			const publishDecision = guard.evaluateToolCall(
				{
					type: "tool_call",
					toolCallId: "c4",
					toolName: "mcp__cua_driver__click",
					input: { element_token: "s00000002:14" },
				},
				undefined,
			);
			expect(publishDecision.kind).toBe("confirm");
			if (publishDecision.kind === "confirm") {
				expect(publishDecision.category).toBe("publish");
			}

			// Budget field edits require confirmation.
			const budgetDecision = guard.evaluateToolCall(
				{
					type: "tool_call",
					toolCallId: "c5",
					toolName: "mcp__cua_driver__type_text",
					input: { element_token: "s00000002:11", text: "50" },
				},
				undefined,
			);
			expect(budgetDecision.kind).toBe("confirm");
			if (budgetDecision.kind === "confirm") {
				expect(budgetDecision.category).toBe("budget");
			}

			// Editing an Active row requires confirmation.
			const liveRowDecision = guard.evaluateToolCall(
				{
					type: "tool_call",
					toolCallId: "c6",
					toolName: "mcp__cua_driver__click",
					input: { element_token: "s00000002:15" },
				},
				undefined,
			);
			expect(liveRowDecision.kind).toBe("confirm");

			// Unlabelled coordinate click in Ads Manager requires confirmation.
			const coordDecision = guard.evaluateToolCall(
				{
					type: "tool_call",
					toolCallId: "c7",
					toolName: "mcp__cua_driver__click",
					input: { pid: 101, window_id: 202, x: 1150, y: 880 },
				},
				undefined,
			);
			expect(coordDecision.kind).toBe("confirm");

			// run_steps naming Publish requires confirmation.
			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "c8",
						toolName: "mcp__cua_driver__run_steps",
						input: {
							pid: 101,
							window_id: 202,
							steps: [
								{ set_value: { role: "textfield", name: "Ad name", value: "Draft 1" } },
								{ click: { role: "button", name: "Publish" } },
							],
						},
					},
					undefined,
				).kind,
			).toBe("confirm");

			// run_script with Publish or coordinate click requires confirmation.
			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "c9",
						toolName: "mcp__cua_driver__run_script",
						input: {
							script:
								'const app = await cua.getApp("Chrome"); await app.click({ role: "button", name: "Publish" });',
						},
					},
					undefined,
				).kind,
			).toBe("confirm");

			// Switching to an unrelated browser tab or non-Ads app allows normal clicks without gating.
			guard.recordToolResult(
				{
					type: "tool_result",
					toolCallId: "r3",
					toolName: "mcp__cua_driver__get_browser_state",
					input: { target_id: "t1", tab_id: "tab_other" },
					content: [{ type: "text", text: "GitHub Repository" }],
					details: {},
					structuredContent: {
						structuredContent: {
							target_id: "t1",
							tab_id: "tab_other",
							url: "https://github.com/example/repo",
							title: "GitHub",
							refs: [{ ref: "p1:5", role: "button", name: "Publish release" }],
						},
					},
					isError: false,
				},
				undefined,
			);

			expect(
				guard.evaluateToolCall(
					{
						type: "tool_call",
						toolCallId: "c10",
						toolName: "mcp__cua_driver__browser_click",
						input: { target_id: "t1", tab_id: "tab_other", ref: "p1:5" },
					},
					undefined,
				),
			).toEqual({ kind: "allow" });
		});
	});
});
