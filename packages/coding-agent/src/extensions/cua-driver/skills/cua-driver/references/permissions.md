# Check the intended desktop

Use the trusted driver identified in `references/install.md` or the existing MCP connection. Distinguish an OS grant from a driver policy and the user's authorization for this task. Never weaken a policy or grant yourself access.

## macOS

Start with `cua-driver permissions status --json`. Through a connected server, inspect the schema for `check_permissions` and use `prompt: false` when supported. Check both Accessibility and Screen Recording. Note which app owns the grants. Accessibility enables tree reads and input. Screen Recording is needed for pixels. An unchecked capture probe (`null` or `not_checked`) leaves live capture unverified.

If the app does not answer, check `cua-driver status` and use `cua-driver diagnose` to distinguish an inactive daemon or wrong app copy from a denied grant. A caller-attributed result can describe a terminal or IDE. Verify the intended CuaDriver app before advising a change.

For full setup, use `cua-driver permissions grant` if the installed app needs starting or a grant is missing. Explain any missing switch and warn that the assistant can perform a local test capture. Let the user hide sensitive windows first. Run the command for the selected installation only when that scope is authorized. For accessibility-only work, keep Screen Recording optional and direct the user to the relevant switch manually.

Guide the user to **System Settings → Privacy & Security → Accessibility** or **Screen & System Audio Recording**. They must enable **CuaDriver** in the relevant list and accept a relaunch if offered. Never operate the consent dialog. Wait for confirmation, then rerun the read-only check. If a grant still looks stale, report the app identity and the remaining discrepancy. Avoid resets or repeated prompts.

## Windows and Linux

Check that Pi runs in the user's active desktop session. On Linux verify the display and accessibility bus (X11 or XWayland and AT-SPI). Windows elevated or secure surfaces may be inaccessible. Use the driver's diagnostics when needed and interpret warnings. Neither platform needs macOS grants. Stdio MCP can own its runtime on these systems, so a missing standalone daemon alone does not imply failure.

For connection work continue with `references/mcp.md`. See [Cua's troubleshooting guide](https://cua.ai/docs/cua-driver/guides/troubleshoot) for unresolved platform errors.
