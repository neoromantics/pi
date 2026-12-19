import type { InlineExtension } from "../core/extensions/types.ts";
import codemodeExtension from "./codemode/index.ts";
import cuaDriverExtension from "./cua-driver/index.ts";
import experienceExtension from "./experience/index.ts";
import llamaExtension from "./llama/index.ts";
import loopGuardExtension from "./loop-guard/index.ts";
import mcpExtension from "./mcp/index.ts";
import metaAdsExtension from "./meta-ads/index.ts";
import toolSearchExtension from "./tool-search/index.ts";

export const builtInExtensions: InlineExtension[] = [
	{ name: "llama.cpp", factory: llamaExtension, builtin: true },
	{ name: "cua-driver", factory: cuaDriverExtension, builtin: true },
	{ name: "meta-ads", factory: metaAdsExtension, builtin: true },
	{ name: "loop-guard", factory: loopGuardExtension, builtin: true },
	{ name: "experience", factory: experienceExtension, builtin: true },
	// Replaceable: an extension that registers `codemode`, `tool_search`, or `/mcp` (such as a third-party
	// MCP extension) takes over instead of running alongside the built-in one.
	{ name: "codemode", factory: codemodeExtension, replaceable: true, builtin: true },
	{ name: "tool-search", factory: toolSearchExtension, replaceable: true, builtin: true },
	{ name: "mcp", factory: mcpExtension, replaceable: true, builtin: true },
];
