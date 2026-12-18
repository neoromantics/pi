import { existsSync } from "node:fs";
import { join } from "node:path";
import { getPackageDir, isBunBinary } from "../config.ts";
import type { ExtensionAPI } from "../core/extensions/types.ts";

/** Register a built-in extension's namesake skill and return its directory for relative resources. */
export function registerBuiltinSkill(pi: ExtensionAPI, name: string): string {
	const packageDir = getPackageDir();
	const srcOrDist = existsSync(join(packageDir, "src")) ? "src" : "dist";
	const root = isBunBinary ? packageDir : join(packageDir, srcOrDist);
	const skillDir = join(root, "extensions", name, "skills", name);
	pi.on("resources_discover", () => ({ skillPaths: [join(skillDir, "SKILL.md")] }));
	return skillDir;
}
