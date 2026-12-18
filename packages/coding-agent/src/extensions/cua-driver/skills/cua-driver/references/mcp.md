# Connect Cua Driver to Pi

Pi owns the MCP transport. Cua's `mcp-config --client pi` preset uses CLI calls. Skip that preset, `cua-driver connect` and `skills install`. Do not run a blocking `cua-driver mcp` process in the shell.

## Use the current session

1. Look for a configured Cua Driver namespace, normally `mcp__cua_driver`. Check direct tools, `tool_search` or `codemode` as available. A namespace lookup such as `return await api("mcp__cua_driver")` in codemode waits for a pending server. Reuse an existing connection. If disabled or failing, preserve that choice and use `/mcp` to inspect its source and advise on reconnecting.
2. If setup was requested and no connection exists, call `cua_driver_connect` with `executable` set to the verified absolute CLI path from `references/install.md`. The tool accepts Pi's PATH or a standard install location. Pi manages the stdio process for this session. No restart or file edit is needed. A saved server with the same normalized name takes precedence.
3. Verify through Pi after registration. Discover the actual tools using the namespace or `tool_search`. If available, call `get_guide` with no topic to list topics without touching the desktop. Alternatively use a non-prompting `check_permissions` call if its schema permits. Distinguish tools discovered, a successful MCP response and permission to use the target app. Report partial success accurately.

If the connector is unavailable, check whether Pi's built-in MCP support or tools are disabled, replaced or restricted. Do not work around those settings. If discovery stalls, report the specific blocker and direct the user to the relevant server in `/mcp` when available. Avoid dumping configuration, secrets or unrelated server details. Never use a desktop action to verify transport.

## Only if the user wants a persistent server

A saved enabled server connects at future startups. Confirm the requested scope and preserve existing entries. Pi's `mcp add` can replace a matching name. Use the same Pi installation and agent directory as this session. For a new personal entry use `pi mcp add cua-driver -- "$driver" mcp` with the verified absolute path in `$driver`. In a source checkout the equivalent launcher is `./pi-test.sh` from the repo root. Use `--local` only for an explicitly requested trusted project. Ask the user to run `/reload` after an external change, then verify the effective connection as above.

See [Pi MCP servers](https://docs.pi.dev/latest/mcp) and [Cua client integration](https://cua.ai/docs/cua-driver/guides/connect-your-agent).
