import test from 'node:test';
import assert from 'node:assert/strict';
import { codexProcessQuery, queryWindows } from '../src/windows.mjs';

// Neither test starts Codex or opens a debugging port. The running-process case
// looks for the read-only PowerShell child responsible for the test itself.
const windows = { skip: process.platform !== 'win32' };
test(
  'The launcher treats an absent desktop process as closed, not a failed check',
  windows,
  async () => {
    const query = codexProcessQuery.replace("'ChatGPT'", "'GlanceNoSuchProcess'");
    assert.equal(await queryWindows(query), false);
  },
);
test(
  'The launcher identifies a running process only when name and path match',
  windows,
  async () => {
    const query = codexProcessQuery.replace("'ChatGPT'", "'powershell'");
    assert.equal(await queryWindows(query), false);
    assert.equal(
      await queryWindows(query.replace('*\\OpenAI.Codex_*\\app\\ChatGPT.exe', '*\\powershell.exe')),
      true,
    );
  },
);
