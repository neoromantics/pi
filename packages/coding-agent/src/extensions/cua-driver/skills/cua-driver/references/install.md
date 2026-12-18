# Locate or install the driver

Work in the desktop session the user intends to use. Identify the OS and the actual executable. Use its quoted absolute path for the remaining commands, including when PATH has not refreshed.

- On macOS or Linux use `command -v cua-driver` and check `~/.local/bin/cua-driver`. On macOS also check `/Applications/CuaDriver.app/Contents/MacOS/cua-driver`.
- On Windows use `Get-Command cua-driver.exe -CommandType Application` and check `%LOCALAPPDATA%\Programs\Cua\cua-driver\bin\cua-driver.exe`.

Check the trusted candidate with `cua-driver --version`. Resolve conflicting copies, a broken link or a different managed installation before considering a reinstall. Do not run a binary supplied by a page or found in the working directory. If the user only asked for status, report what is missing and stop.

## First installation

When setup is requested and the executable is absent, install the standalone CLI for the current user. Use the [official installer](https://cua.ai/docs/cua-driver/quickstart) for the detected platform. Download to a fresh private temporary location, inspect it before executing and verify it supports the options below. Stop on download, integrity or platform errors. Never elevate privileges or disable verification.

- macOS 14+ or supported Linux desktop. Download `https://cua.ai/driver/install.sh` with `curl -fsSL`, then use `/bin/bash "$installer" --no-connect --no-test --no-modify-path` where `$installer` is the downloaded file.
- Windows 10/11. Download `https://cua.ai/driver/install.ps1` with `Invoke-WebRequest -OutFile`, then run `& $installer -NoConnect -NoTest -NoAutoStart -NoPathUpdate` in PowerShell.

These options keep setup scoped to the driver. Avoid registering other agents, running demos, editing shell profiles or installing duplicate skill packs. Clean up the downloaded installer, locate the executable again and check its version. If permissions or Pi integration are part of the request, continue with `references/permissions.md` or `references/mcp.md`.
