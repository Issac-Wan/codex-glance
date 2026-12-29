// Test only in a private temporary directory. Never activate or restart Codex.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') {
  console.log('Skipping Windows-only setup checks.');
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), 'glance-windows-'));
const root = fileURLToPath(new URL('../', import.meta.url));
const fx = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319');
const csc = join(fx, 'csc.exe');
const fixture = join(dir, 'Fixture.exe');
const checks = join(dir, 'Checks.exe');

function run(file, args) {
  const result = spawnSync(file, args, {
    cwd: root,
    timeout: 90000,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error || result.status !== 0)
    throw result.error || Error('Windows checks failed. Inspect ' + dir);
}

run(csc, ['/nologo', '/target:winexe', '/out:' + fixture, join(root, 'tests/windows/Fixture.cs')]);
run(csc, [
  '/target:exe',
  '/main:Checks',
  '/lib:' + join(fx, 'WPF'),
  '/out:' + checks,
  '@' + join(root, 'windows/Glance.rsp'),
  join(root, 'tests/windows/Checks.cs'),
  join(root, 'tests/windows/EndToEnd.cs'),
]);
run(checks, [join(root, 'tests/windows/worker.mjs')]);
unlinkSync(fixture);
unlinkSync(checks);
rmdirSync(dir);
