import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { ToolCallEvent, ToolInfo, ToolResultEvent } from "../../core/extensions/types.ts";

export type ApprovalCategory = "publish" | "budget" | "live_edit" | "event" | "experiment" | "unlabelled_cua";

export type ApprovalDecision =
	| { kind: "allow" }
	| { kind: "block"; reason: string }
	| {
			kind: "confirm";
			category: ApprovalCategory;
			title: string;
			message: string;
	  };

interface RecordedElement {
	text: string;
	isAdsManager: boolean;
}

interface ParsedToolName {
	server?: string;
	local: string;
}

const MAX_RECORDED_ELEMENTS = 1000;
const MAX_PREVIEW_CHARS = 240;

const BUILTIN_NON_API_TOOLS = new Set([
	"read",
	"write",
	"edit",
	"grep",
	"find",
	"ls",
	"codemode",
	"tool_search",
	"cua_driver_connect",
	"list_mcp_resources",
	"list_mcp_resource_templates",
	"read_mcp_resource",
]);

const READ_ONLY_CUA_TOOLS = new Set([
	"agent_display",
	"browser_prepare",
	"check_for_update",
	"check_permissions",
	"clipboard_read",
	"end_session",
	"get_accessibility_tree",
	"get_agent_cursor_state",
	"get_browser_state",
	"get_config",
	"get_cursor_position",
	"get_desktop_state",
	"get_guide",
	"get_recording_state",
	"get_screen_size",
	"get_session",
	"get_window_state",
	"health_report",
	"list_apps",
	"list_sessions",
	"list_windows",
	"move_cursor",
	"page",
	"parse_visual_regions",
	"scroll",
	"start_recording",
	"start_session",
	"stop_recording",
	"verify_state",
	"zoom",
]);

const MUTATING_CUA_TOOLS = new Set([
	"browser_click",
	"browser_dialog",
	"browser_download",
	"browser_navigate",
	"browser_pointer",
	"browser_select",
	"browser_set_input_files",
	"browser_type",
	"click",
	"double_click",
	"drag",
	"hotkey",
	"invoke_menu",
	"kill_app",
	"launch_app",
	"press_key",
	"right_click",
	"run_script",
	"run_steps",
	"set_value",
	"type_text",
]);

const CUA_TOOL_NAMES = new Set([...READ_ONLY_CUA_TOOLS, ...MUTATING_CUA_TOOLS]);

const CUA_COORDINATE_CLICK_TOOLS = new Set([
	"click",
	"double_click",
	"right_click",
	"browser_click",
	"browser_pointer",
	"type_text",
]);

const NON_META_AD_PLATFORM_RE =
	/\b(google[_-]?ads|tiktok[_-]?ads|linkedin[_-]?ads|snapchat[_-]?ads|pinterest[_-]?ads|reddit[_-]?ads|amazon[_-]?ads|microsoft[_-]?ads|bing[_-]?ads)\b/i;

const META_ADS_SERVER_OR_TOOL_RE =
	/\b(meta[_-]?ads?|facebook[_-]?ads?|fb[_-]?ads?|instagram[_-]?ads?|ig[_-]?ads?|marketing[_-]?api|ads[_-]?manager)\b/i;

const META_AD_ENTITY_TOOL_RE =
	/\b(ad[_-]?account|adaccount|ad[_-]?set|adset|ad[_-]?creative|adcreative|ad[_-]?image|ad[_-]?video|ad[_-]?experiment|ad[_-]?study|custom[_-]?audience|conversion[_-]?api|capi|pixel|campaign|adgroup)\b/i;

const READ_VERB_PREFIX_RE =
	/^(get|list|read|fetch|search|describe|inspect|check|query|view|find|lookup|audit|diagnose|report|analyze|preview|estimate|validate)(_|$)/i;

const READ_ONLY_NOUN_RE =
	/(^|_)(insights|metrics|stats|summary|overview|diagnostics|status|history|changelog|benchmark|benchmarks)(_|$)/i;

const MUTATING_VERB_RE =
	/(^|_)(create|add|draft|new|save|populate|upload|update|edit|modify|patch|set|change|publish|launch|activate|enable|resume|unpause|pause|disable|delete|archive|remove|submit|send|fire|track|start|increase|decrease|duplicate|clone|stop|end|apply|execute|confirm|boost|promote|run|approve|replace|restore|assign|unassign|link|unlink|attach|detach|grant|revoke|invite)(_|$)/i;

const DRAFT_CREATION_PREFIX_RE = /^(create|add|draft|new|save_draft|populate|upload)(_|$)/i;

const CREATIVE_ASSET_RE = /(ad_?creative|ad_?image|ad_?video|creative|media|asset)/i;

const PUBLISH_OR_EVENT_TOOL_RE =
	/(publish|launch|activate|enable|resume|unpause|go_?live|boost|promote|run_?(campaign|ad|adset|test|experiment)|start_?(experiment|test|study|campaign|ad)|submit_?event|send_?event|fire_?event|track_?event)/i;

const BUDGET_TOOL_RE = /(budget|spend_?cap|bid|billing|payment|funding)/i;

const ACTIVE_STATUS_VALUES = new Set(["ACTIVE", "PUBLISHED", "ENABLED", "LIVE", "ON"]);
const DRAFT_STATUS_VALUES = new Set(["PAUSED", "DRAFT"]);

const STATUS_KEYS = new Set([
	"status",
	"configured_status",
	"effective_status",
	"campaign_status",
	"adset_status",
	"ad_status",
	"state",
]);

const PUBLISH_BOOLEAN_KEYS = new Set(["publish", "activate", "is_published", "auto_publish"]);
const DRAFT_BOOLEAN_KEYS = new Set(["draft", "is_draft"]);

const BUDGET_KEYS = new Set([
	"daily_budget",
	"lifetime_budget",
	"budget",
	"budget_amount",
	"spend_cap",
	"account_spend_cap",
	"bid_amount",
	"bid_cap",
	"target_cost",
	"roas_average_floor",
	"pacing_type",
]);

const ADS_MANAGER_URL_RE =
	/\b(adsmanager\.facebook\.com|ads\.facebook\.com|business\.facebook\.com\/(?:adsmanager|events_manager)|events_manager)\b/i;
const FACEBOOK_HOST_RE = /\b(?:[a-z0-9-]+\.)*(?:facebook\.com|fb\.com|meta\.com|instagram\.com)\b/i;
const ADS_MANAGER_TITLE_RE = /\b(Meta\s+Ads\s+Manager|Facebook\s+Ads\s+Manager|Ads\s+Manager)\b/i;
const META_CONTEXT_MARKER_RE =
	/\b(Campaigns|Ad\s+sets|Meta\s+Business\s+Suite|act_\d+|Daily\s+budget|Lifetime\s+budget|Attribution|Events\s+Manager|Business\s+Manager)\b/i;
const NON_ADS_APP_RE = /\b(TextEdit|Finder|Calculator|Terminal|iTerm2|System\s+Settings|Xcode|Notes|Mail)\b/i;

const BENIGN_DRAFT_PHRASES_RE =
	/\b(save\s+(?:as\s+)?draft|save\s+draft|close\s+without\s+publishing|discard\s+draft|unpublished|draft\s+only|new\s+draft)\b/gi;

const CUA_PUBLISH_RE =
	/\b(publish(?:\s+all|\s+changes|\s+campaign|\s+ad\s*set|\s+ad|\s+draft)?|review\s+and\s+publish|launch|go\s+live|turn\s+on|activate|resume\s+delivery|confirm\s+publish|submit\s+ad|submit\s+campaign|place\s+order|send\s+test\s+event|fire\s+event|submit\s+event)\b/i;

const CUA_BUDGET_RE =
	/\b((?:increase|decrease|edit|update|change|set)?\s*(?:daily|lifetime)?\s*budget|bid\s+cap|bid\s+amount|cost\s+per\s+result\s+goal|roas\s+goal|spend\s+cap|spending\s+limit|account\s+spending\s+limit|billing|payment\s+method|add\s+funds|pay\s+now)\b/i;

const CUA_LIVE_EDIT_RE =
	/\b(delete|archive|remove|turn\s+off|pause|deactivate|disable|stop\s+delivery|end\s+campaign|delivery\s+toggle|status\s+switch)\b/i;

const CUA_ACTIVE_ROW_RE = /\b(Active|Delivering|In\s+learning)\b/i;
const CUA_ACTIVE_EDIT_ACTION_RE = /\b(edit|save|confirm|update|toggle|switch|checkbox)\b/i;
const CUA_ACTION_KEY_RE = /^(enter|return|space|spacebar|delete|backspace| )$/i;

const GRAPH_API_HOST_RE = /\b(graph\.facebook\.com|graph\.instagram\.com|ads\.facebook\.com)\b/i;
const BASH_MUTATING_HTTP_RE =
	/(?:^|[\s;|&])(?:(?:-X|--request)\s+['"]?(POST|PUT|PATCH|DELETE)\b|(?:-d|--data(?:-raw|-binary|-urlencode)?|-F|--form)\b|requests\.(?:post|put|patch|delete)\s*\(|method\s*[:=]\s*['"]?(?:POST|PUT|PATCH|DELETE)['"]?)/i;

/** Enforce approval boundaries for Meta Ads execution across API/MCP, bash, and CUA tools. */
export class MetaAdsGuard {
	private adsManagerByTarget = new Map<string, boolean>();
	private windowRows = new Map<string, Map<number, string>>();
	private elements = new Map<string, RecordedElement>();
	private lastActiveIsAdsManager = false;

	reset(): void {
		this.adsManagerByTarget.clear();
		this.windowRows.clear();
		this.elements.clear();
		this.lastActiveIsAdsManager = false;
	}

	recordToolResult(event: ToolResultEvent, toolInfo: ToolInfo | undefined): void {
		if (event.isError || !isCuaTool(event.toolName, toolInfo)) return;

		const parsed = parseToolName(event.toolName);
		const payloads = collectStructuredPayloads(event.structuredContent);
		const textParts = collectTextContent(event.content, payloads);
		const combinedText = textParts.join("\n");

		const targetKey = targetKeyFromInput(event.input) ?? targetKeyFromPayloads(payloads);
		this.recordTabStatesFromBind(payloads);
		const isAdsManager = detectAdsManagerObservation(payloads, combinedText, targetKey, this.adsManagerByTarget);
		if (isAdsManager !== undefined) {
			if (targetKey) this.adsManagerByTarget.set(targetKey, isAdsManager);
			this.lastActiveIsAdsManager = isAdsManager;
		}

		const effectiveAdsManager =
			isAdsManager ?? (targetKey ? this.adsManagerByTarget.get(targetKey) : undefined) ?? false;
		this.recordSnapshotElements(parsed.local, event.input, payloads, combinedText, effectiveAdsManager);
	}

	evaluateToolCall(event: ToolCallEvent, toolInfo: ToolInfo | undefined): ApprovalDecision {
		if (isCuaTool(event.toolName, toolInfo)) {
			return this.evaluateCuaToolCall(event.toolName, event.input, toolInfo);
		}
		if (event.toolName === "bash" || event.toolName === "powershell") {
			const command = typeof event.input.command === "string" ? event.input.command : "";
			return evaluateShellCommand(command);
		}
		if (BUILTIN_NON_API_TOOLS.has(event.toolName)) {
			return { kind: "allow" };
		}
		return evaluateMetaAdsApiTool(event.toolName, toolInfo, event.input);
	}

	private recordTabStatesFromBind(payloads: Record<string, unknown>[]): void {
		for (const payload of payloads) {
			const targetId = typeof payload.target_id === "string" ? payload.target_id : undefined;
			const tabs = Array.isArray(payload.tabs) ? payload.tabs : undefined;
			if (!targetId || !tabs) continue;
			for (const tab of tabs) {
				if (!isRecord(tab) || typeof tab.tab_id !== "string") continue;
				const url = typeof tab.url === "string" ? tab.url : "";
				const title = typeof tab.title === "string" ? tab.title : "";
				const key = `tab:${targetId}:${tab.tab_id}`;
				if (ADS_MANAGER_URL_RE.test(url) || ADS_MANAGER_TITLE_RE.test(title)) {
					this.adsManagerByTarget.set(key, true);
					this.lastActiveIsAdsManager = true;
				} else if (url && !FACEBOOK_HOST_RE.test(url)) {
					this.adsManagerByTarget.set(key, false);
				}
			}
		}
	}

	private recordSnapshotElements(
		localToolName: string,
		input: Record<string, unknown>,
		payloads: Record<string, unknown>[],
		combinedText: string,
		isAdsManager: boolean,
	): void {
		const winKey = windowKeyFromInput(input) ?? windowKeyFromPayloads(payloads);

		for (const payload of payloads) {
			const snapshotId = typeof payload.snapshot_id === "string" ? payload.snapshot_id : undefined;
			const elements = Array.isArray(payload.elements) ? payload.elements : undefined;
			const treeMarkdown = typeof payload.tree_markdown === "string" ? payload.tree_markdown : undefined;
			const treeDiff = typeof payload.tree_diff === "string" ? payload.tree_diff : undefined;

			if (snapshotId && (elements || treeMarkdown || treeDiff)) {
				const isDiff = Boolean(treeDiff) || (typeof input.since === "string" && !treeMarkdown);
				const rows = isDiff && winKey ? new Map(this.windowRows.get(winKey)) : new Map<number, string>();
				if (treeDiff && /\breindexed:/i.test(treeDiff)) {
					rows.clear();
				}
				if (elements) {
					for (const item of elements) {
						if (!isRecord(item)) continue;
						const index = typeof item.element_index === "number" ? item.element_index : undefined;
						const token = typeof item.element_token === "string" ? item.element_token : undefined;
						const desc = formatElementRecord(item);
						if (!desc) continue;
						if (index !== undefined) rows.set(index, desc);
						if (token) this.putElement(token, desc, isAdsManager);
					}
				}
				if (treeMarkdown) {
					parseMarkdownRows(treeMarkdown, rows);
				}
				if (treeDiff) {
					applyDiffRows(treeDiff, rows);
				}
				if (winKey) {
					this.windowRows.set(winKey, rows);
				}
				for (const [index, desc] of rows) {
					this.putElement(`${snapshotId}:${index}`, desc, isAdsManager);
				}
			}

			for (const listKey of ["refs", "nodes", "items"] as const) {
				const list = payload[listKey];
				if (!Array.isArray(list)) continue;
				for (const item of list) {
					if (!isRecord(item)) continue;
					const ref = typeof item.ref === "string" ? item.ref : undefined;
					const desc = formatElementRecord(item);
					if (ref && desc) this.putElement(ref, desc, isAdsManager);
				}
			}
		}

		// Fallback for text-only browser or window snapshots.
		if (localToolName === "get_window_state" || localToolName === "run_steps") {
			const headerSnap = /\bsnapshot_id\s*[:=]\s*"?(s[0-9a-f]{8})"?/i.exec(combinedText)?.[1];
			if (headerSnap) {
				const isDiff = typeof input.since === "string" && /\n[+~-]\s*\[\d+\]/.test(combinedText);
				const rows = isDiff && winKey ? new Map(this.windowRows.get(winKey)) : new Map<number, string>();
				if (isDiff) applyDiffRows(combinedText, rows);
				else parseMarkdownRows(combinedText, rows);
				if (winKey) this.windowRows.set(winKey, rows);
				for (const [index, desc] of rows) {
					this.putElement(`${headerSnap}:${index}`, desc, isAdsManager);
				}
			}
		}

		for (const line of combinedText.split("\n")) {
			const browserRefMatch = /\b(p\d+:\d+)\b/.exec(line);
			if (browserRefMatch?.[1]) {
				this.putElement(browserRefMatch[1], line.trim(), isAdsManager);
			}
		}
	}

	private putElement(key: string, text: string, isAdsManager: boolean): void {
		if (this.elements.has(key)) this.elements.delete(key);
		this.elements.set(key, { text, isAdsManager });
		while (this.elements.size > MAX_RECORDED_ELEMENTS) {
			const oldest = this.elements.keys().next().value;
			if (oldest === undefined) break;
			this.elements.delete(oldest);
		}
	}

	private evaluateCuaToolCall(
		toolName: string,
		input: Record<string, unknown>,
		toolInfo: ToolInfo | undefined,
	): ApprovalDecision {
		const local = parseToolName(toolName).local;
		if (READ_ONLY_CUA_TOOLS.has(local)) return { kind: "allow" };
		if (toolInfo?.annotations?.readOnlyHint === true && !MUTATING_CUA_TOOLS.has(local)) {
			return { kind: "allow" };
		}

		if (local === "run_steps") {
			const steps = Array.isArray(input.steps) ? input.steps : [];
			for (let i = 0; i < steps.length; i++) {
				const rawStep = steps[i];
				if (isObservationStep(rawStep)) continue;
				const extracted = isRecord(rawStep) ? extractRunStep(rawStep, input) : undefined;
				if (!extracted) {
					if (this.isInAdsManagerContext(input)) {
						return { kind: "block", reason: `Cannot inspect Ads Manager step ${i + 1}. Use a named action.` };
					}
					continue;
				}
				const decision = this.evaluateSingleCuaStep(extracted.tool, extracted.args);
				if (decision.kind === "block") return decision;
				if (decision.kind === "confirm") {
					// The driver dispatches the entire batch after a single tool_call hook.
					if (!steps.slice(i + 1).every(isObservationStep)) {
						return {
							kind: "block",
							reason: `Batch not run. Step ${i + 1} needs approval. Send it separately and verify the result before continuing.`,
						};
					}
					return {
						...decision,
						message: `Step ${i + 1} of ${steps.length} (${extracted.tool}): ${decision.message}`,
					};
				}
			}
			return { kind: "allow" };
		}

		if (local === "run_script") {
			const script = typeof input.script === "string" ? input.script : "";
			if (!this.isInAdsManagerContext(input, script)) return { kind: "allow" };
			// Driver-side scripts do not emit a Pi tool_call for each action they perform.
			const source = JSON.stringify(script);
			if (!script.trim() || source.length > MAX_PREVIEW_CHARS) {
				return {
					kind: "block",
					reason: "Cannot review the full Ads Manager script. Use individual CUA tools and verify each change.",
				};
			}
			return {
				kind: "confirm",
				category: "live_edit",
				title: "Confirm entire Ads Manager desktop script",
				message: `This runs every action in the script without further prompts.\n${source}`,
			};
		}

		return this.evaluateSingleCuaStep(local, input);
	}

	private evaluateSingleCuaStep(localToolName: string, input: Record<string, unknown>): ApprovalDecision {
		if (READ_ONLY_CUA_TOOLS.has(localToolName)) return { kind: "allow" };
		if (localToolName === "browser_navigate") return { kind: "allow" };

		const token = typeof input.element_token === "string" ? input.element_token : undefined;
		const ref = typeof input.ref === "string" ? input.ref : undefined;
		const resolved = (token ? this.elements.get(token) : undefined) ?? (ref ? this.elements.get(ref) : undefined);

		const inAdsManager = this.isInAdsManagerContext(input, undefined, resolved);
		if (!inAdsManager) return { kind: "allow" };

		if (
			localToolName === "hotkey" ||
			(localToolName === "press_key" && typeof input.key === "string" && CUA_ACTION_KEY_RE.test(input.key)) ||
			((token || ref) && !resolved)
		) {
			return {
				kind: "confirm",
				category: "unlabelled_cua",
				title: "Confirm unverified Ads Manager control",
				message: `Check the current focus and target before allowing "${localToolName}".\n${previewObject(input)}`,
			};
		}

		if (localToolName === "browser_pointer") {
			const action = typeof input.action === "string" ? input.action.toLowerCase() : "";
			if (action === "scroll" || action === "hover" || action === "move") {
				return { kind: "allow" };
			}
		}

		if (localToolName === "browser_dialog") {
			const action = typeof input.action === "string" ? input.action.toLowerCase() : "";
			if (action === "accept" || action === "ok" || action === "confirm") {
				return {
					kind: "confirm",
					category: "publish",
					title: "Confirm Ads Manager browser dialog",
					message: `Accept page dialog in Meta Ads Manager (${previewObject(input)}).`,
				};
			}
			return { kind: "allow" };
		}

		// Match element/control descriptors rather than typed ad copy so drafting creative text does not false-positive.
		const targetLabels = [
			typeof input.name === "string" ? input.name : "",
			typeof input.label === "string" ? input.label : "",
			typeof input.title === "string" ? input.title : "",
			typeof input.role === "string" ? input.role : "",
			typeof input.menu_path === "string" ? input.menu_path : "",
			Array.isArray(input.menu_path)
				? input.menu_path.filter((x): x is string => typeof x === "string").join(" > ")
				: "",
			resolved?.text ?? "",
		]
			.filter(Boolean)
			.join(" | ");

		const sanitizedTarget = targetLabels.replace(BENIGN_DRAFT_PHRASES_RE, " ");
		const selectedValue =
			localToolName === "browser_select" || localToolName === "set_value"
				? [typeof input.value === "string" ? input.value : "", typeof input.label === "string" ? input.label : ""]
						.filter(Boolean)
						.join(" ")
				: "";

		if (CUA_PUBLISH_RE.test(sanitizedTarget) || CUA_PUBLISH_RE.test(selectedValue)) {
			return {
				kind: "confirm",
				category: "publish",
				title: "Confirm Meta Ads publish or live activation",
				message: `Action "${localToolName}" targets "${previewText(targetLabels || selectedValue)}" in Ads Manager.`,
			};
		}

		if (CUA_BUDGET_RE.test(sanitizedTarget)) {
			const valueSuffix =
				typeof input.text === "string" || typeof input.value === "string"
					? ` with "${previewText(String(input.text ?? input.value))}"`
					: "";
			return {
				kind: "confirm",
				category: "budget",
				title: "Confirm Meta Ads budget or spend change",
				message: `Action "${localToolName}" modifies "${previewText(targetLabels)}"${valueSuffix} in Ads Manager.`,
			};
		}

		if (
			CUA_LIVE_EDIT_RE.test(sanitizedTarget) ||
			(CUA_ACTIVE_ROW_RE.test(resolved?.text ?? "") && CUA_ACTIVE_EDIT_ACTION_RE.test(sanitizedTarget)) ||
			((localToolName === "set_value" || localToolName === "browser_select") &&
				ACTIVE_STATUS_VALUES.has(selectedValue.trim().toUpperCase()))
		) {
			return {
				kind: "confirm",
				category: "live_edit",
				title: "Confirm live Meta Ads edit",
				message: `Action "${localToolName}" targets "${previewText(targetLabels || selectedValue)}" in Ads Manager.`,
			};
		}

		const hasCoordinate = typeof input.x === "number" && typeof input.y === "number";
		const hasSemanticTarget = Boolean(
			token || ref || typeof input.name === "string" || typeof input.label === "string",
		);
		if (CUA_COORDINATE_CLICK_TOOLS.has(localToolName) && hasCoordinate && !hasSemanticTarget) {
			return {
				kind: "confirm",
				category: "unlabelled_cua",
				title: "Confirm unlabelled coordinate action in Ads Manager",
				message: `Action "${localToolName}" targets raw coordinates (${input.x}, ${input.y}) without an accessibility token or DOM ref.`,
			};
		}

		return { kind: "allow" };
	}

	private isInAdsManagerContext(
		input: Record<string, unknown>,
		extraText?: string,
		resolved?: RecordedElement,
	): boolean {
		if (resolved?.isAdsManager) return true;

		const explicitTarget = targetKeyFromInput(input);
		if (explicitTarget) {
			const recorded = this.adsManagerByTarget.get(explicitTarget);
			if (recorded !== undefined) return recorded;
		}

		const inlineHints = [
			typeof input.app === "string" ? input.app : "",
			typeof input.window === "string" ? input.window : "",
			typeof input.url === "string" ? input.url : "",
			typeof input.name === "string" ? input.name : "",
			typeof input.label === "string" ? input.label : "",
			extraText ?? "",
		]
			.filter(Boolean)
			.join("\n");

		if (ADS_MANAGER_URL_RE.test(inlineHints) || ADS_MANAGER_TITLE_RE.test(inlineHints)) {
			return true;
		}

		if (explicitTarget || typeof input.app === "string" || typeof input.window === "string") {
			if (NON_ADS_APP_RE.test(inlineHints)) return false;
		}

		return !explicitTarget && this.lastActiveIsAdsManager;
	}
}

function evaluateShellCommand(command: string): ApprovalDecision {
	if (!GRAPH_API_HOST_RE.test(command) || !BASH_MUTATING_HTTP_RE.test(command)) {
		return { kind: "allow" };
	}

	const isDraftCreateOnly =
		/\/act_\d+\/(campaigns|adsets|ads|adcreatives|adimages|advideos)\b/i.test(command) &&
		/(?:\bstatus\s*=\s*PAUSED|"status"\s*:\s*"PAUSED"|'status'\s*:\s*'PAUSED'|\bstatus\s*=\s*DRAFT)/i.test(command) &&
		!/\/(events|adexperiments)\b/i.test(command) &&
		!/\bDELETE\b/i.test(command) &&
		!/\bACTIVE\b/i.test(command);

	if (isDraftCreateOnly) return { kind: "allow" };

	return {
		kind: "confirm",
		category: "live_edit",
		title: "Confirm Meta Marketing API mutation via shell",
		message: `Shell command performs a non-draft Meta API mutation:\n${previewText(command)}`,
	};
}

function evaluateMetaAdsApiTool(
	toolName: string,
	toolInfo: ToolInfo | undefined,
	input: Record<string, unknown>,
): ApprovalDecision {
	if (!isMetaAdsApiTool(toolName, toolInfo, input)) {
		return { kind: "allow" };
	}

	const local = parseToolName(toolName).local;
	const summary = inspectMetaInput(input);

	if (
		(toolInfo?.annotations?.readOnlyHint === true && !MUTATING_VERB_RE.test(local)) ||
		((READ_VERB_PREFIX_RE.test(local) || READ_ONLY_NOUN_RE.test(local)) &&
			!MUTATING_VERB_RE.test(local) &&
			!summary.hasActiveStatus &&
			!summary.hasPublishFlag)
	) {
		return { kind: "allow" };
	}

	if (PUBLISH_OR_EVENT_TOOL_RE.test(local) || summary.hasActiveStatus || summary.hasPublishFlag) {
		const category: ApprovalCategory = /event/i.test(local)
			? "event"
			: /experiment|test|study/i.test(local)
				? "experiment"
				: "publish";
		return {
			kind: "confirm",
			category,
			title: "Confirm Meta Ads publish, event, or activation",
			message: `Tool "${toolName}" activates, publishes, or submits live events:\n${previewObject(input)}`,
		};
	}

	const isDraftCreate =
		DRAFT_CREATION_PREFIX_RE.test(local) &&
		!BUDGET_TOOL_RE.test(local) &&
		(CREATIVE_ASSET_RE.test(local) || summary.hasDraftStatus);

	if (isDraftCreate) {
		return { kind: "allow" };
	}

	if (BUDGET_TOOL_RE.test(local) || summary.hasBudgetKey) {
		return {
			kind: "confirm",
			category: "budget",
			title: "Confirm Meta Ads budget or spend change",
			message: `Tool "${toolName}" sets or modifies budget, bid, or spend parameters:\n${previewObject(input)}`,
		};
	}

	return {
		kind: "confirm",
		category: "live_edit",
		title: "Confirm Meta Ads account or campaign change",
		message: `Tool "${toolName}" mutates Meta Ads state without an explicit PAUSED/DRAFT create status:\n${previewObject(input)}`,
	};
}

function isMetaAdsApiTool(toolName: string, toolInfo: ToolInfo | undefined, input: Record<string, unknown>): boolean {
	const parsed = parseToolName(toolName);
	const namespaceNames = [
		parsed.server ?? "",
		toolInfo?.namespace?.name ?? "",
		...(toolInfo?.namespace?.aliases ?? []),
	]
		.filter(Boolean)
		.join(" ");

	const combinedNames = `${namespaceNames} ${parsed.local}`;
	const hasActId = containsActId(input);

	if (NON_META_AD_PLATFORM_RE.test(combinedNames) && !hasActId) {
		return false;
	}

	if (META_ADS_SERVER_OR_TOOL_RE.test(combinedNames) || META_AD_ENTITY_TOOL_RE.test(parsed.local)) {
		return true;
	}

	if (
		hasActId ||
		Object.hasOwn(input, "ad_account_id") ||
		Object.hasOwn(input, "adset_id") ||
		Object.hasOwn(input, "campaign_id") ||
		Object.hasOwn(input, "pixel_id")
	) {
		return true;
	}

	return false;
}

function isCuaTool(toolName: string, toolInfo: ToolInfo | undefined): boolean {
	const parsed = parseToolName(toolName);
	const ns = [parsed.server ?? "", toolInfo?.namespace?.name ?? "", ...(toolInfo?.namespace?.aliases ?? [])]
		.filter(Boolean)
		.join(" ");
	if (/\b(cua|cua[-_]driver|computer[-_]use|playwright)\b/i.test(ns)) {
		return true;
	}
	return (toolName.startsWith("mcp__") || Boolean(toolInfo?.namespace)) && CUA_TOOL_NAMES.has(parsed.local);
}

function parseToolName(toolName: string): ParsedToolName {
	if (!toolName.startsWith("mcp__")) {
		return { local: toolName };
	}
	const rest = toolName.slice("mcp__".length);
	const splitAt = rest.indexOf("__");
	if (splitAt < 0) return { local: rest };
	return {
		server: rest.slice(0, splitAt),
		local: rest.slice(splitAt + 2),
	};
}

interface InputSummary {
	hasActiveStatus: boolean;
	hasDraftStatus: boolean;
	hasPublishFlag: boolean;
	hasBudgetKey: boolean;
}

function inspectMetaInput(value: unknown, depth = 0, summary?: InputSummary): InputSummary {
	const acc = summary ?? {
		hasActiveStatus: false,
		hasDraftStatus: false,
		hasPublishFlag: false,
		hasBudgetKey: false,
	};
	if (depth > 6 || value === null || value === undefined) return acc;
	if (Array.isArray(value)) {
		for (const item of value) inspectMetaInput(item, depth + 1, acc);
		return acc;
	}
	if (!isRecord(value)) return acc;

	for (const [rawKey, val] of Object.entries(value)) {
		const key = rawKey.toLowerCase();
		if (STATUS_KEYS.has(key) && typeof val === "string") {
			const upper = val.trim().toUpperCase();
			if (ACTIVE_STATUS_VALUES.has(upper)) acc.hasActiveStatus = true;
			if (DRAFT_STATUS_VALUES.has(upper)) acc.hasDraftStatus = true;
		}
		if (PUBLISH_BOOLEAN_KEYS.has(key) && val === true) {
			acc.hasPublishFlag = true;
		}
		if (DRAFT_BOOLEAN_KEYS.has(key) && val === true) {
			acc.hasDraftStatus = true;
		}
		if (BUDGET_KEYS.has(key) && val !== undefined && val !== null && val !== "") {
			acc.hasBudgetKey = true;
		}
		inspectMetaInput(val, depth + 1, acc);
	}
	return acc;
}

function containsActId(value: unknown, depth = 0): boolean {
	if (depth > 4 || value === null || value === undefined) return false;
	if (typeof value === "string") return /\bact_\d{4,}\b/.test(value);
	if (Array.isArray(value)) return value.some((item) => containsActId(item, depth + 1));
	if (!isRecord(value)) return false;
	return Object.values(value).some((v) => containsActId(v, depth + 1));
}

function isObservationStep(step: unknown): boolean {
	return (
		isRecord(step) &&
		(Object.hasOwn(step, "wait_for") || Object.hasOwn(step, "expect")) &&
		Object.keys(step).every((key) => key === "wait_for" || key === "expect" || key === "timeout_ms")
	);
}

function extractRunStep(
	rawStep: Record<string, unknown>,
	parentInput: Record<string, unknown>,
): { tool: string; args: Record<string, unknown> } | undefined {
	const inheritedDefaults: Record<string, unknown> = {};
	for (const key of ["pid", "window_id", "app", "window"] as const) {
		if (parentInput[key] !== undefined) inheritedDefaults[key] = parentInput[key];
	}

	if (typeof rawStep.tool === "string") {
		if (isRecord(rawStep.args)) {
			return { tool: rawStep.tool, args: { ...inheritedDefaults, ...rawStep.args } };
		}
		return { tool: rawStep.tool, args: { ...inheritedDefaults, ...rawStep } };
	}

	for (const key of Object.keys(rawStep)) {
		if (MUTATING_CUA_TOOLS.has(key) || READ_ONLY_CUA_TOOLS.has(key)) {
			const nested = rawStep[key];
			if (isRecord(nested)) {
				return { tool: key, args: { ...inheritedDefaults, ...nested } };
			}
		}
	}
	return undefined;
}

function collectStructuredPayloads(structuredContent: unknown): Record<string, unknown>[] {
	const payloads: Record<string, unknown>[] = [];
	if (!isRecord(structuredContent)) return payloads;
	payloads.push(structuredContent);
	if (isRecord(structuredContent.structuredContent)) {
		payloads.push(structuredContent.structuredContent);
	}
	return payloads;
}

function collectTextContent(
	content: readonly (TextContent | ImageContent)[],
	payloads: Record<string, unknown>[],
): string[] {
	const texts: string[] = [];
	for (const block of content) {
		if (block.type === "text") {
			texts.push(block.text);
			const trimmed = block.text.trim();
			if (trimmed.startsWith("{")) {
				try {
					const parsed: unknown = JSON.parse(trimmed);
					if (isRecord(parsed)) payloads.push(parsed);
				} catch {
					// Plain text snapshot; ignore JSON parse failure.
				}
			}
		}
	}
	for (const payload of payloads) {
		if (typeof payload.tree_markdown === "string") texts.push(payload.tree_markdown);
		if (typeof payload.tree_diff === "string") texts.push(payload.tree_diff);
		if (typeof payload.url === "string") texts.push(payload.url);
		if (typeof payload.title === "string") texts.push(payload.title);
		if (typeof payload.window_title === "string") texts.push(payload.window_title);
	}
	return texts;
}

function detectAdsManagerObservation(
	payloads: Record<string, unknown>[],
	combinedText: string,
	targetKey: string | undefined,
	knownTargets: Map<string, boolean>,
): boolean | undefined {
	let url = "";
	let title = "";
	let app = "";
	for (const payload of payloads) {
		if (!url && typeof payload.url === "string") url = payload.url;
		if (!title && typeof payload.title === "string") title = payload.title;
		if (!title && typeof payload.window_title === "string") title = payload.window_title;
		if (!app && typeof payload.app_name === "string") app = payload.app_name;
		if (!app && typeof payload.app === "string") app = payload.app;
	}

	if (ADS_MANAGER_URL_RE.test(url) || ADS_MANAGER_URL_RE.test(combinedText) || ADS_MANAGER_TITLE_RE.test(title)) {
		return true;
	}
	if (ADS_MANAGER_TITLE_RE.test(combinedText) && META_CONTEXT_MARKER_RE.test(combinedText)) {
		return true;
	}
	if (url && !FACEBOOK_HOST_RE.test(url)) {
		return false;
	}
	const appOrTitle = `${app} ${title}`.trim();
	if (appOrTitle && NON_ADS_APP_RE.test(appOrTitle)) {
		return false;
	}
	if (targetKey && knownTargets.has(targetKey)) {
		return knownTargets.get(targetKey);
	}
	return undefined;
}

function targetKeyFromInput(input: Record<string, unknown>): string | undefined {
	if (typeof input.target_id === "string" && typeof input.tab_id === "string") {
		return `tab:${input.target_id}:${input.tab_id}`;
	}
	return windowKeyFromInput(input);
}

function targetKeyFromPayloads(payloads: Record<string, unknown>[]): string | undefined {
	for (const payload of payloads) {
		if (typeof payload.target_id === "string" && typeof payload.tab_id === "string") {
			return `tab:${payload.target_id}:${payload.tab_id}`;
		}
	}
	return windowKeyFromPayloads(payloads);
}

function windowKeyFromInput(input: Record<string, unknown>): string | undefined {
	if (typeof input.pid === "number" && typeof input.window_id === "number") {
		return `win:${input.pid}:${input.window_id}`;
	}
	if (isRecord(input.target) && typeof input.target.pid === "number" && typeof input.target.window_id === "number") {
		return `win:${input.target.pid}:${input.target.window_id}`;
	}
	return undefined;
}

function windowKeyFromPayloads(payloads: Record<string, unknown>[]): string | undefined {
	for (const payload of payloads) {
		if (typeof payload.pid === "number" && typeof payload.window_id === "number") {
			return `win:${payload.pid}:${payload.window_id}`;
		}
	}
	return undefined;
}

function parseMarkdownRows(markdown: string, rows: Map<number, string>): void {
	for (const line of markdown.split("\n")) {
		const match = /^\s*\[(\d+)\]\s*(.+)$/.exec(line);
		if (match?.[1] && match[2]) {
			rows.set(Number(match[1]), match[2].trim());
		}
	}
}

function applyDiffRows(diff: string, rows: Map<number, string>): void {
	for (const line of diff.split("\n")) {
		const removed = /^\s*-\s*\[(\d+)\]/.exec(line);
		if (removed?.[1]) {
			rows.delete(Number(removed[1]));
			continue;
		}
		const updated = /^\s*[+~]\s*\[(\d+)\]\s*(.+)$/.exec(line);
		if (updated?.[1] && updated[2]) {
			rows.set(Number(updated[1]), updated[2].trim());
		}
	}
}

function formatElementRecord(item: Record<string, unknown>): string {
	const parts = [
		typeof item.role === "string" ? item.role : "",
		typeof item.label === "string" ? item.label : "",
		typeof item.name === "string" ? item.name : "",
		typeof item.text === "string" ? item.text : "",
		typeof item.title === "string" ? item.title : "",
		typeof item.value === "string" ? item.value : "",
	].filter(Boolean);
	return parts.join(" ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function previewText(text: string): string {
	const normalized = text.replace(/\s+/g, " ").trim();
	return normalized.length > MAX_PREVIEW_CHARS ? `${normalized.slice(0, MAX_PREVIEW_CHARS - 3)}...` : normalized;
}

function previewObject(value: Record<string, unknown>): string {
	try {
		return previewText(JSON.stringify(value));
	} catch {
		return "[unserializable input]";
	}
}
