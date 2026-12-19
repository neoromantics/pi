import type { AgentTool } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { afterEach, describe, expect, it, vi } from "vitest";
import experienceExtension from "../../src/extensions/experience/index.ts";
import { createHarness, createTestUiContext, getToolResult, type Harness } from "./harness.ts";

const procedure = {
	goal: "Open a document and confirm its title",
	when: "A document must be opened and checked",
	steps: ["Open the document with the open tool", "Read the title with the title tool"],
	why: "The title shows the right document opened",
	verify: "The title matches the requested document",
	exceptions: "Skip when the document is already open",
};

function tool(name: string): AgentTool {
	return {
		name,
		label: name,
		description: name,
		parameters: Type.Object({}),
		execute: async () => ({ content: [{ type: "text", text: `${name} done` }], details: {} }),
	};
}

describe("experience commands", () => {
	const harnesses: Harness[] = [];

	afterEach(() => {
		while (harnesses.length > 0) harnesses.pop()?.cleanup();
	});

	async function start() {
		const notes: Array<{ message: string; type?: string }> = [];
		const harness = await createHarness({
			tools: [tool("open_doc"), tool("read_title")],
			initialActiveToolNames: ["open_doc", "read_title"],
			extensionFactories: [experienceExtension],
		});
		harnesses.push(harness);
		await harness.session.bindExtensions({
			mode: "tui",
			uiContext: createTestUiContext({ notify: (message, type) => notes.push({ message, type }) }),
		});
		return { harness, notes };
	}

	// A user request with two distinct steps, so there is something to save.
	async function work(harness: Harness) {
		harness.setResponses([
			fauxAssistantMessage([fauxToolCall("open_doc", {})], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxToolCall("read_title", {})], { stopReason: "toolUse" }),
			fauxAssistantMessage("The title matches."),
		]);
		await harness.session.prompt("Open the document and check its title");
	}

	async function command(harness: Harness, text: string) {
		await harness.session.prompt(text);
		await vi.waitFor(() => expect(harness.getPendingResponseCount()).toBe(0));
		await harness.session.waitForIdle();
	}

	async function save(harness: Harness): Promise<string> {
		await work(harness);
		harness.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("experience", { action: "record", previous: true, evidence: "Title matched", procedure })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Saved."),
		]);
		await command(harness, "/experience save");
		const text = getToolResult(harness, "experience")
			.content.map((c) => (c.type === "text" ? c.text : ""))
			.join("");
		const id = /([a-f0-9]{12})/.exec(text)?.[1];
		if (!id) throw new Error(`No procedure ID in: ${text}`);
		return id;
	}

	it("saves the last run through the model and lists it", async () => {
		const { harness, notes } = await start();
		const id = await save(harness);

		await harness.session.prompt("/experience");
		const listing = notes.at(-1)?.message ?? "";
		expect(listing).toContain(id);
		expect(listing).toContain("Open a document and confirm its title");
		expect(listing).toContain("/experience save");
	});

	it("does not ask the model when the last run has nothing to save", async () => {
		const { harness, notes } = await start();
		harness.setResponses([fauxAssistantMessage("Hello.")]);
		await harness.session.prompt("Say hello");

		await harness.session.prompt("/experience save");

		expect(notes.at(-1)).toMatchObject({ type: "warning" });
		expect(notes.at(-1)?.message).toContain("Nothing to save");
		expect(harness.getPendingResponseCount()).toBe(0);
		expect(harness.session.messages.filter((m) => m.role === "user")).toHaveLength(1);
	});

	it("loads a saved method by ID with a task and records that the model read it", async () => {
		const { harness } = await start();
		const id = await save(harness);

		harness.setResponses([
			fauxAssistantMessage([fauxToolCall("experience", { action: "read", id })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Applying it."),
		]);
		await command(harness, `/experience load ${id} open the budget document`);

		const users = harness.session.messages.filter((m) => m.role === "user");
		const request = JSON.stringify(users.at(-1)?.content);
		expect(request).toContain(id);
		expect(request).toContain("open the budget document");
		const result = getToolResult(harness, "experience")
			.content.map((c) => (c.type === "text" ? c.text : ""))
			.join("");
		expect(result).toContain("Read the title with the title tool");
		expect(
			harness.sessionManager.getBranch().some((e) => e.type === "custom" && e.customType === "experience-note"),
		).toBe(true);
	});

	it("finds a method by words and picks it when only one matches", async () => {
		const { harness } = await start();
		const id = await save(harness);

		harness.setResponses([
			fauxAssistantMessage([fauxToolCall("experience", { action: "read", id })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Loaded."),
		]);
		await command(harness, "/experience load confirm its title");

		const users = harness.session.messages.filter((m) => m.role === "user");
		expect(JSON.stringify(users.at(-1)?.content)).toContain("wait for my task");
	});

	it("reports an unknown ID and an empty library without calling the model", async () => {
		const { harness, notes } = await start();

		await harness.session.prompt("/experience load");
		expect(notes.at(-1)?.message).toContain("No saved procedures");

		await save(harness);
		await harness.session.prompt("/experience load aaaaaaaaaaaa");
		expect(notes.at(-1)).toMatchObject({ type: "warning" });
		expect(notes.at(-1)?.message).toContain("Unknown procedure");
	});
});
