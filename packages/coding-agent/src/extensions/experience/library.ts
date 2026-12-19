// A private, bounded library of general methods. Evidence and run-specific state stay in Pi's session.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { searchCatalog } from "@earendil-works/pi-codemode/discovery";
import lockfile from "proper-lockfile";
import { type Static, Type } from "typebox";
import { Compile } from "typebox/compile";
import { getAgentDir } from "../../config.ts";
import type { ExtensionContext } from "../../core/extensions/types.ts";

const LIMIT = 100;
const line = (maxLength: number) => Type.String({ minLength: 3, maxLength, pattern: "\\S" });

export const procedureSchema = Type.Object(
	{
		goal: line(100),
		when: line(180),
		steps: Type.Array(line(200), { minItems: 2, maxItems: 8 }),
		why: line(200),
		verify: line(200),
		exceptions: line(200),
	},
	{ additionalProperties: false },
);

export const idSchema = Type.String({ pattern: "^[a-f0-9]{12}$" });
const itemSchema = Type.Object(
	{
		id: idSchema,
		method: procedureSchema,
		worked: Type.Integer({ minimum: 1 }),
		failed: Type.Integer({ minimum: 0 }),
		lastFailed: Type.Boolean(),
		updated: Type.Integer({ minimum: 0 }),
	},
	{ additionalProperties: false },
);
const validateFile = Compile(
	Type.Object(
		{ version: Type.Literal(1), items: Type.Array(itemSchema, { maxItems: LIMIT }) },
		{ additionalProperties: false },
	),
);

type Method = Static<typeof procedureSchema>;
export type Procedure = Static<typeof itemSchema>;

// Defense in depth for model-written prose. Never derive these fields from raw tool arguments or results.
const privateData =
	/[\p{Cc}\p{Cf}<>`]|https?:\/\/|www\.|@|(?:^|\s)(?:[~.]?\/|[A-Za-z]:\\)|\d{5,}|\b(?:pid|window_id|element_token|session_id|account_id|access_token|api[_ -]?key|bearer|password|secret|cookie)\b|\b(?:x|y)\s*[:=]\s*\d|\b\d+\s*,\s*\d+\b|\b[\w-]{32,}\b/iu;

function checkMethod(method: Method): void {
	const fields = [method.goal, method.when, ...method.steps, method.why, method.verify, method.exceptions];
	if (fields.some((field) => privateData.test(field))) {
		throw new Error("Use generic single-line prose without identifiers, URLs, credentials, paths or coordinates.");
	}
}

export class ExperienceLibrary {
	readonly scope: string;
	readonly label: string;
	private readonly file: string | undefined;
	private readonly local: Procedure[] = [];

	constructor(ctx: ExtensionContext, label: string) {
		this.label = label;
		this.scope = createHash("sha256").update(ctx.cwd).update("\0").update(label).digest("hex");
		if (ctx.isProjectTrusted() && ctx.sessionManager.getSessionFile()) {
			this.file = join(getAgentDir(), "experience", `${this.scope}.json`);
		}
	}

	get persistent(): boolean {
		return this.file !== undefined;
	}

	async list(): Promise<Procedure[]> {
		if (!this.file) return this.local;
		let source: string;
		try {
			source = await readFile(this.file, "utf8");
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
			throw error;
		}
		let data: unknown;
		const invalid = "Invalid experience library. The file was left unchanged.";
		try {
			data = JSON.parse(source);
		} catch {
			throw new Error(invalid);
		}
		if (!validateFile.Check(data)) throw new Error(invalid);
		for (const item of data.items) checkMethod(item.method);
		return data.items;
	}

	// Automatic suggestions hide a method after a failure. Explicit searches can find it for reassessment.
	async search(query: string, mode: "suggest" | "search"): Promise<Procedure[]> {
		const items = (await this.list())
			.filter((item) => mode === "search" || !item.lastFailed)
			.sort((a, b) => b.worked - b.failed - (a.worked - a.failed) || b.updated - a.updated);
		const tools = items.map(({ id, method }) => ({
			name: id,
			description: `${method.goal} ${method.when}`,
			inputSchema: { type: "object" },
		}));
		const matches = searchCatalog({ tools, namespaces: [] }, query, 3);
		return matches.map(({ name }) => items.find((item) => item.id === name)!);
	}

	add(method: Method, signal?: AbortSignal): Promise<Procedure> {
		checkMethod(method);
		return this.update(signal, (items) => {
			const existing = items.find(
				(item) =>
					item.method.goal.toLowerCase() === method.goal.toLowerCase() &&
					item.method.when.toLowerCase() === method.when.toLowerCase(),
			);
			if (existing) throw new Error(`Procedure ${existing.id} already exists. Keep this result as a checkpoint.`);
			const item = {
				id: randomUUID().replaceAll("-", "").slice(0, 12),
				method,
				worked: 1,
				failed: 0,
				lastFailed: false,
				updated: Date.now(),
			};
			items.unshift(item);
			items.length = Math.min(items.length, LIMIT);
			return item;
		});
	}

	report(id: string, result: "worked" | "failed" | "forget", signal?: AbortSignal): Promise<Procedure> {
		return this.update(signal, (items) => {
			const index = items.findIndex((candidate) => candidate.id === id);
			if (index < 0) throw new Error("Unknown procedure in this workspace and scope.");
			const [item] = items.splice(index, 1);
			if (result !== "forget") {
				item[result]++;
				item.lastFailed = result === "failed";
				item.updated = Date.now();
				items.unshift(item);
			}
			return item;
		});
	}

	// Read under the lock so concurrent Pi sessions cannot lose each other's reports.
	private async update(
		signal: AbortSignal | undefined,
		change: (items: Procedure[]) => Procedure,
	): Promise<Procedure> {
		signal?.throwIfAborted();
		if (!this.file) return change(this.local);
		const file = this.file;
		await mkdir(dirname(file), { recursive: true, mode: 0o700 });
		let lockError: Error | undefined;
		const release = await lockfile.lock(file, {
			realpath: false,
			retries: { retries: 4, minTimeout: 40 },
			onCompromised: (error) => {
				lockError = error;
			},
		});
		try {
			const items = await this.list();
			const item = change(items);
			const temp = `${file}.${randomUUID()}.tmp`;
			try {
				await writeFile(temp, JSON.stringify({ version: 1, items }), { mode: 0o600, flag: "wx", signal });
				signal?.throwIfAborted();
				if (lockError) throw lockError;
				await rename(temp, file);
			} catch (error) {
				await unlink(temp).catch(() => {});
				throw error;
			}
			return item;
		} finally {
			if (!lockError) await release();
		}
	}
}
