---
name: glance
description: Help the user check or configure the Codex Glance inline usage bar on Windows. Use when the user explicitly asks about this plugin, its status, a missing status bar, or its themes.
---

# Codex Glance

Use the installed Glance helper for Windows. For a status check, run the following read-only PowerShell command.

~~~powershell
$glance = Join-Path $env:LOCALAPPDATA 'CodexGlance\CodexGlance.exe'
if (Test-Path -LiteralPath $glance) { & $glance --status | Out-String } else { 'Helper absent' }
~~~

Only the status "Inline" indicates a mounted composer. "Ready" means that the app is connected but a composer has not been found. "Armed" means the user has chosen one automatic reopen after manually quitting with Ctrl+Q. In that case ask them to let Glance reopen the app. Do not close the app for them.

For an existing or skipped instance, explain the one-time "完全退出 Codex 后重开一次" option. For a theme change or when the user asks to open settings, launch the installed Glance settings window with the argument "--settings". Use the Codex plugin manager for enabling, disabling, and removing this plugin.

If the Windows helper is absent, the user can install it from CodexGlance-Setup.exe in the Windows distribution. Explain that it adds a per-user login item, can request one reopen on cold launch and uses a temporary local debugging port. Never report a working status bar merely because a plugin is installed. Do not read transcripts, credentials, unrelated configuration or debugging sockets to answer a status request.
