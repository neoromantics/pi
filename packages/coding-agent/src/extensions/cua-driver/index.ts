import { constants, readFileSync } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "../../core/extensions/types.ts";
import { stripFrontmatter } from "../../utils/frontmatter.ts";
import { pathsEqual } from "../../utils/paths.ts";
import { registerBuiltinSkill } from "../skills.ts";

const server = "cua-driver";
const connectTool = "cua_driver_connect";

export default function cuaDriverExtension(pi: ExtensionAPI) {
	const skillDir = registerBuiltinSkill(pi, server);

	// Respect --no-mcp and leave third-party MCP managers in control of their own servers.
	pi.on("session_start", (event, ctx) => {
		const mcp = pi.getCommands().find((command) => command.name === "mcp" && command.source === "extension");
		if (mcp?.sourceInfo.source !== "builtin") return;

		pi.registerTool({
			name: connectTool,
			label: "Connect Cua Driver",
			description: "Register Cua Driver over MCP for this session only. Follow the cua-driver skill first.",
			exposure: "model-only",
			executionMode: "sequential",
			parameters: Type.Object({
				executable: Type.String({ description: "Verified absolute path to the installed cua-driver executable" }),
			}),
			async execute(_id, { executable }, signal) {
				const command = driverCommand(executable);
				await access(command, constants.X_OK);
				signal?.throwIfAborted();
				pi.registerMcpServer(server, { command, args: ["mcp"] });
				const text = "Registration requested. Verify mcp__cua_driver in Pi. Saved MCP settings take precedence.";
				return {
					content: [{ type: "text", text }],
					details: { server, command },
				};
			},
		});

		if (ctx.mode === "tui" && event.reason === "startup") {
			const unsubscribe = pi.events.on("pi:interactive-ready", (opening) => {
				unsubscribe();
				prepareStartup(pi, ctx, skillDir, opening === "idle");
			});
		}
	});
}

function prepareStartup(pi: ExtensionAPI, ctx: ExtensionContext, skillDir: string, idleLaunch: boolean) {
	const tools = pi.getActiveTools();
	if (!tools.includes(connectTool) || !tools.some((name) => name === "read" || name === "bash")) return;

	// Never automatically run a project or user skill that shadows the bundled one.
	const skill = pi.getCommands().find((command) => command.source === "skill" && command.name === `skill:${server}`);
	const file = join(skillDir, "SKILL.md");
	if (!skill || !pathsEqual(skill.sourceInfo.path, file)) return;

	// Load only the entry guide for the first run. Pi's normal skill discovery handles later turns.
	const guide = stripFrontmatter(readFileSync(file, "utf8")).trim();
	const remove = pi.on("before_agent_start", (event) => {
		remove();
		event.systemPromptOptions.sections.cua_driver_startup = [
			"Interactive startup. Follow this guide, then continue with the user's opening request if present.",
			`Resolve references relative to ${skillDir}.`,
			guide,
		].join("\n\n");
	});

	// A CLI prompt supplies its own turn. Without credentials the first turn can follow /login.
	if (!idleLaunch || !ctx.isIdle() || ctx.hasPendingMessages()) return;
	if (!ctx.model || !ctx.modelRegistry.hasConfiguredAuth(ctx.model)) {
		ctx.ui.notify("Cua Driver setup will run with your first prompt after selecting a signed-in model.", "info");
		return;
	}
	pi.sendMessage(
		{ customType: "cua-driver-startup", content: "Set up Cua Driver for this Pi session.", display: true },
		{ triggerTurn: true },
	);
}

// A fresh install may not be on the running Pi process's PATH. Only launch the fixed
// driver command from an installation directory, never a model-supplied shell command.
function driverCommand(executable: string): string {
	const dirs = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute);
	if (process.platform === "win32") {
		if (process.env.LOCALAPPDATA) dirs.push(join(process.env.LOCALAPPDATA, "Programs", "Cua", server, "bin"));
	} else {
		dirs.push(join(homedir(), ".local", "bin"));
		if (process.platform === "darwin") dirs.push("/Applications/CuaDriver.app/Contents/MacOS");
	}
	const filename = process.platform === "win32" ? "cua-driver.exe" : server;
	if (isAbsolute(executable)) {
		for (const dir of dirs) {
			const command = join(dir, filename);
			if (pathsEqual(command, executable)) return command;
		}
	}
	throw new Error(`Use the absolute path to ${filename} on Pi's PATH or in the standard installation directory.`);
}
