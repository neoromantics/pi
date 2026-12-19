// Carry verified progress across Pi session boundaries and disclose reusable procedures on demand.
import type { ExtensionAPI, ExtensionContext } from "../../core/extensions/types.ts";
import { ExperienceLibrary, type Procedure } from "./library.ts";
import { EXPERIENCE_TOOL, failedTool, latestNote, type Note, recentRun, START, savedSegment } from "./run.ts";
import { ADVISORY, describe, experienceTool, summary } from "./tool.ts";

export default function experienceExtension(pi: ExtensionAPI) {
	let library: ExperienceLibrary | undefined;
	let restore = true;
	let reminded = false;
	let recovered: string | undefined;
	let userRun = false;
	let warned = false;

	pi.registerFlag("no-experience", { type: "boolean", description: "Disable experience capture and recall" });
	pi.registerFlag("experience-scope", {
		type: "string",
		description: "Separate procedure library within this workspace",
	});

	pi.on("session_start", (_event, ctx) => {
		library = undefined;
		restore = true;
		reminded = false;
		recovered = undefined;
		userRun = false;
		warned = false;
		if (pi.getFlag("no-experience")) return;
		const scope = pi.getFlag("experience-scope");
		if (scope !== undefined && (typeof scope !== "string" || !scope.trim() || /[\p{Cc}\p{Cf}]/u.test(scope))) {
			return ctx.ui.notify("Experience disabled. Supply a nonempty, single-line scope.", "warning");
		}
		const label = scope?.trim() ?? "";
		library = new ExperienceLibrary(ctx, label);
		pi.registerTool(experienceTool(pi, library));
	});

	pi.on("session_tree", () => {
		restore = true;
		reminded = false;
		recovered = undefined;
	});

	pi.on("session_compact", () => {
		restore = true;
	});

	// Pi emits message_end before appending the message, including user steering delivered mid-run.
	pi.on("message_end", (event) => {
		if (event.message.role !== "user" || !library || !pi.getActiveTools().includes(EXPERIENCE_TOOL)) return;
		pi.appendEntry(START, library.scope);
		reminded = false;
		userRun = true;
	});

	pi.on("before_agent_start", async (event, ctx) => {
		if (!library || !pi.getActiveTools().includes(EXPERIENCE_TOOL)) return;
		userRun = event.messageType === "user";
		if (event.messageType !== "user") {
			pi.appendEntry(START, null);
			return;
		}
		const hints: string[] = [];
		if (restore) {
			const state = workingMemory(ctx, library);
			if (state) hints.push(state);
			restore = false;
		}

		// Reuse the same local ranking as tool discovery. Keep procedure bodies out of the prompt.
		const query = event.prompt
			.slice(0, 1000)
			.replace(/\b(can|do|me|my|please|we|you)\b/gi, " ")
			.trim();
		if (query) {
			try {
				const matches = await library.search(query, "suggest");
				if (matches.length) {
					hints.push("Possible methods. Use experience read by ID if relevant.", ...matches.map(summary));
				}
			} catch {
				if (!warned) ctx.ui.notify("Could not read saved procedures. Use /experience to inspect.", "warning");
				warned = true;
			}
		}
		if (hints.length) return { message: reference(hints.join("\n")) };
	});

	// Compaction can occur mid-run, with no new before_agent_start. Only amend already scheduled requests.
	pi.on("context", (event, ctx) => {
		if (!userRun || !library || !pi.getActiveTools().includes(EXPERIENCE_TOOL)) return;
		const last = event.messages.at(-1);
		const hints: string[] = [];
		if (restore) {
			const state = workingMemory(ctx, library);
			if (state) hints.push(state);
			restore = false;
		}
		const failed = last?.role === "toolResult" && failedTool(last);
		if (
			last?.role === "toolResult" &&
			last.toolName !== EXPERIENCE_TOOL &&
			(!reminded || failed) &&
			!ctx.hasPendingMessages()
		) {
			const run = recentRun(ctx.sessionManager.getBranch(), library.scope);
			const source = run.checkpoint?.sources.at(-1);
			if (run.checkpoint && source && source !== recovered && failed) {
				hints.push("A later step failed. Check current state against this checkpoint.", formatNote(run.checkpoint));
				recovered = source;
			}
			if (!reminded && run.opened && (run.failure?.source || run.tools.length >= 2)) {
				hints.push(
					`If you tried method ${run.opened}, report its verified result with experience record or failed.`,
				);
				reminded = true;
			} else if (!reminded && !run.opened && !run.reported && run.tools.length >= 2) {
				hints.push(
					`Recent calls — ${run.tools.slice(-6).join(" → ")}. Check the effect. If useful, record this segment with experience, including a general procedure if reusable. Continue the user's task within its scope.`,
				);
				reminded = true;
			}
		}
		if (hints.length) event.messages.push({ role: "custom", ...reference(hints.join("\n")), timestamp: Date.now() });
	});

	pi.registerCommand("experience", {
		description:
			"Inspect saved methods, save the last run, load <id or words>, show <id>, search <query> or forget <id>",
		handler: async (args, ctx) => {
			if (!library) return ctx.ui.notify("Experience is disabled.", "info");
			const [command, ...rest] = args.trim().split(/\s+/);
			const value = rest.join(" ");
			if (command === "save") return saveLastRun(pi, ctx, library, value);
			if (command === "load") return loadMethod(pi, ctx, library, value);
			if (command === "show" || command === "forget") {
				const item = (await library.list()).find((candidate) => candidate.id === value);
				if (!item) return ctx.ui.notify("Unknown procedure. Use /experience to list IDs.", "warning");
				if (command === "show") {
					const note = latestNote(ctx.sessionManager.getBranch(), library.scope, "execution", item.id);
					const details = [describe(item)];
					if (note) details.push(formatNote(note), `Session entries — ${note.sources.join(", ")}`);
					return ctx.ui.notify(details.join("\n"), "info");
				}
				if (!ctx.hasUI || !(await ctx.ui.confirm("Forget this procedure?", summary(item)))) return;
				await library.report(item.id, "forget");
				return ctx.ui.notify("Procedure removed. Existing session history is unchanged.", "info");
			}
			if (command === "search" && value) {
				const matches = await library.search(value, "search");
				return ctx.ui.notify(matches.map(summary).join("\n") || "No matching methods.", "info");
			}
			if (command) {
				return ctx.ui.notify(
					"Use /experience, save, load <id or words>, show <id>, search <query> or forget <id>.",
					"warning",
				);
			}
			const outcome = latestNote(ctx.sessionManager.getBranch(), library.scope, "outcome");
			const methods = await library.list();
			const lines = [
				workingMemory(ctx, library),
				outcome && formatNote(outcome),
				`${methods.length} procedures · ${library.persistent ? "workspace library" : "in memory only"} · ${library.label || "default scope"}`,
				...methods.slice(0, 8).map(summary),
				"/experience save · load <id or words> · show <id> · search <query> · forget <id>",
			];
			ctx.ui.notify(lines.filter(Boolean).join("\n"), "info");
		},
	});
}

// The model writes the procedure and Pi ties it to the run's tool results, so a command asks the model instead of writing.
function saveLastRun(pi: ExtensionAPI, ctx: ExtensionContext, library: ExperienceLibrary, focus: string) {
	if (!ctx.isIdle()) return ctx.ui.notify("Wait for the current run to finish, then save it.", "warning");
	const run = recentRun(ctx.sessionManager.getBranch(), library.scope, "latest");
	const segment = savedSegment(run, true);
	if (!segment || segment.tools.length < 2) {
		return ctx.ui.notify("Nothing to save. The last run has no clean sequence of two distinct steps.", "warning");
	}
	pi.sendUserMessage(
		[
			"Save the part of the previous run that worked as a reusable experience.",
			'Call the experience tool alone with action "record", previous true, evidence of the observed result, and a general procedure.',
			"Describe the method, when it applies, why it works and how to verify it. Leave out identifiers, URLs, paths, coordinates and client details.",
			"If nothing was verified to work, say so and save nothing. Run no other tools first.",
			focus && `Focus on: ${focus}`,
		]
			.filter(Boolean)
			.join(" "),
	);
}

// Reading goes through the experience tool so the session records which method the model opened.
async function loadMethod(pi: ExtensionAPI, ctx: ExtensionContext, library: ExperienceLibrary, args: string) {
	if (!ctx.isIdle()) return ctx.ui.notify("Wait for the current run to finish, then load a method.", "warning");
	const methods = await library.list();
	if (!methods.length) return ctx.ui.notify("No saved procedures in this scope.", "info");

	let item: Procedure | undefined;
	let task = "";
	const byId = /^([a-f0-9]{12})(?:\s+([\s\S]*))?$/.exec(args);
	if (byId) {
		item = methods.find((candidate) => candidate.id === byId[1]);
		task = byId[2]?.trim() ?? "";
		if (!item) return ctx.ui.notify("Unknown procedure. Use /experience to list IDs.", "warning");
	} else {
		const candidates = args ? await library.search(args, "search") : methods;
		if (!candidates.length) return ctx.ui.notify("No matching methods.", "info");
		item = await choose(ctx, candidates);
		if (!item) return;
	}
	pi.sendUserMessage(
		[
			`Load saved experience ${item.id} (${item.method.goal}).`,
			`Call the experience tool alone with action "read" and id "${item.id}".`,
			task
				? `Then recheck the current state and apply it to this task: ${task}`
				: "Then say in one sentence what it does and wait for my task.",
		].join(" "),
	);
}

async function choose(ctx: ExtensionContext, items: Procedure[]): Promise<Procedure | undefined> {
	if (items.length === 1) return items[0];
	const labels = items.map(summary);
	if (!ctx.hasUI) {
		ctx.ui.notify([...labels, "Use /experience load <id>."].join("\n"), "info");
		return undefined;
	}
	const picked = await ctx.ui.select("Load which procedure?", labels);
	return picked === undefined ? undefined : items[labels.indexOf(picked)];
}

function reference(text: string) {
	return { customType: "experience-reference", display: false, content: `${ADVISORY}\n${text}` };
}

function workingMemory(ctx: ExtensionContext, library: ExperienceLibrary): string {
	const entries = ctx.sessionManager.getBranch();
	const note = latestNote(entries, library.scope, "execution");
	const prior = note?.kind === "failed" ? latestNote(entries, library.scope, "record") : undefined;
	const run = recentRun(entries, library.scope, "latest");
	return [
		prior && formatNote(prior),
		note && formatNote(note),
		run.opened && `Previously opened method — ${run.opened}. Read again if needed.`,
		run.beforeFailure && `Before the interruption, effect unverified — ${run.beforeFailure.tools.join(" → ")}`,
		run.failure && `Last interruption or failure — ${run.failure.name}`,
		run.tools.length >= 2 && `Recent calls, effect unverified — ${run.tools.join(" → ")}`,
	]
		.filter(Boolean)
		.join("\n");
}

function formatNote(note: Note): string {
	const label =
		note.kind === "record" ? "Reported success" : note.kind === "failed" ? "Failed attempt" : "Business outcome";
	return [
		`${label}${note.id ? ` (${note.id})` : ""} — ${note.evidence}`,
		note.tools.join(" → "),
		note.next && `Previously planned — ${note.next}`,
	]
		.filter(Boolean)
		.join("\n");
}
