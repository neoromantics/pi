# Find a permitted access path

Identify the task and missing facts first. For any live read, draft or account change, establish the intended client and account and the user's authorization for that scope. Ask if ambiguous. Never enumerate unrelated accounts to guess. If the operator prefers exports for analysis, use `references/reporting.md` to request only the missing aggregates.

## Discover capabilities in this session

Prefer an approved Marketing API integration or MCP server (read-only tools for inspection; write-capable tools only when populating authorized drafts or applying explicitly confirmed changes). Check the declared tools and their schemas. Pi may append a snapshot of its discovery tools when you read this guide. A tool name, a connected server and permission to access a particular ad account are three separate facts.

- With `tool_search`, search for the specific capability, such as Meta ad account details, campaign insights or draft creation. Inspect the matching tools once loaded.
- In `codemode`, find candidates with `searchTools()` and inspect their signatures with `api()`. A namespace lookup can wait for a connecting server.
- Verify the chosen operation, fields, units and scope before calling it. When creating draft campaigns, ad sets or ads, explicitly set `status: "PAUSED"` (or draft mode) so nothing goes live accidentally. Do not infer an endpoint, token, server name or tool from this guide. Never search local configuration or shell history for credentials.

## Establish scope

Use the smallest authorized read that identifies the account. Check the returned identity against the request, then currency, time zone and budget money units (such as cents vs whole currency) as relevant. Resolve a mismatch with the operator before reading metrics or populating drafts. For a connection check, report exactly what this proves and stop. For an audit, use `references/reporting.md` to scope the next read.

## Verify each change

For a draft, confirm the intended parent campaign and ad set, identity, creative, destination and tracking. Reuse the operator's choices. If they asked for review, stop once the draft is saved and verified. Give them its ID or link, status and any unresolved fields. Distinguish a saved draft from a paused object created in the account.

Before a live change, show the account, object, current and proposed settings, budget owner, currency, daily or lifetime amount and schedule as applicable. Confirm the exact change. A request to continue work or a loop guard prompt grants no additional authority. Respect a refusal across all tools.

Inspect each MCP result in codemode, including `isError`. A script can finish after a nested call failed. Read back the affected object and compare the account, ID, status and changed fields with the request. After a timeout, interruption or partial failure, reconcile what actually changed before another write. If uncertain, report the last verified state and ask for help. Never repeat an unverified creation or publication.

## If blocked

- If Pi's built-in `/mcp` is available, guide the user to inspect the relevant server, reconnect or sign in there as appropriate. Let them complete login, consent or MFA privately. Recheck access with a read after they return.
- If the integration is absent, disabled or lacks the needed capability, identify the missing capability for the administrator (or fall back to `references/desktop.md` when the operator authorizes Ads Manager UI). Use `/reload` after external setup. Never ask the marketer for an app ID, token, callback URL or secret.
- On a rate limit or outage, honor the retry window or use a dated export. Do not switch accounts or bypass permissions. Explain which part of the work can still proceed.
- When API or MCP cannot perform the task, for evidence exclusive to the interface, or when the operator asks to work in Ads Manager UI, see `references/desktop.md`. Missing authorization is never a reason to use the desktop.
