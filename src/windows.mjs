// Windows PowerShell is part of Windows 10 and 11. Only fixed read-only
// queries are used. The launcher never changes the user's execution policy.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
const powershell = join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);
const execute = promisify(execFile);
export async function queryWindows(command) {
  const { stdout } = await execute(
    powershell,
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);' + command,
    ],
    { timeout: 30000, windowsHide: true, encoding: 'utf8', maxBuffer: 32768 },
  );
  return stdout.trim() ? JSON.parse(stdout) : null;
}
// Get-Process -Name can exit with code 1 even with SilentlyContinue when the
// application is closed. GetProcessesByName returns an empty collection.
export const codexProcessQuery =
  "[bool]([System.Diagnostics.Process]::GetProcessesByName('ChatGPT') | Where-Object { $_.SessionId -eq [System.Diagnostics.Process]::GetCurrentProcess().SessionId -and $_.Path -like '*\\OpenAI.Codex_*\\app\\ChatGPT.exe' } | Select-Object -First 1 -ExpandProperty Id) | ConvertTo-Json -Compress";
export async function isCodexOpen() {
  const result = await queryWindows(codexProcessQuery);
  if (typeof result !== 'boolean') throw Error('Unknown application state');
  return result;
}

// Only replay navigation, never actions, file arguments, prompts or switches.
export function launchRequest(line) {
  if (typeof line !== 'string' || line.length > 120) return null;
  const match =
    /^launch (glow|line)(?: (codex:\/\/(?:threads\/(?:new|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})|settings|skills)\/?))?$/.exec(
      line,
    );
  return match ? { look: match[1], link: match[2] || '' } : null;
}
