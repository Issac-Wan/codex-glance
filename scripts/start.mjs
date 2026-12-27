// Start only the Store application, and only on explicit request. No service,
// profile edits, policy changes, shortcuts, or app restarts are required.
import { fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, readFile } from 'node:fs/promises';
import { join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { queryWindows, isCodexOpen } from '../src/windows.mjs';
import { setTimeout as pause } from 'node:timers/promises';
import { activePort } from '../src/desktop.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
async function inspect() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 4)) throw Error('Node.js 22.4 or newer is required.');
  if (process.platform !== 'win32')
    throw Error('Codex Glance requires Windows. Preview the UI in docs/preview.html.');
  for (const file of [
    'dist/glance.js',
    'scripts/helper.mjs',
    'src/desktop.mjs',
    'src/reader.mjs',
    'src/usage.mjs',
    'src/windows.mjs',
    'src/limits.mjs',
  ]) {
    await access(join(root, file)).catch(() => {
      throw Error('Missing files. Extract the complete folder.');
    });
  }
  // Fixed read-only Windows cmdlets. No PowerShell script file is executed.
  const pkg = await queryWindows(
    'Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 InstallLocation,PackageFamilyName,Version | ConvertTo-Json -Compress',
  ).catch(() => null);
  if (
    !pkg?.InstallLocation ||
    !isAbsolute(pkg.InstallLocation) ||
    pkg.PackageFamilyName !== 'OpenAI.Codex_2p2nqsd0c76g0'
  )
    throw Error('Microsoft Store edition of Codex Desktop not found.');
  const app = join(pkg.InstallLocation, 'app', 'ChatGPT.exe');
  await access(app).catch(() => {
    throw Error('Unrecognized Codex Desktop layout.');
  });
  const alreadyOpen = await isCodexOpen().catch(() => {
    throw Error('Cannot check whether Codex is already open.');
  });
  return {
    app,
    version: pkg.Version,
    alreadyOpen: !!alreadyOpen,
    paths: [
      join(process.env.APPDATA, 'Codex', 'web', 'Codex', 'DevToolsActivePort'),
      join(
        process.env.LOCALAPPDATA,
        'Packages',
        pkg.PackageFamilyName,
        'LocalCache',
        'Roaming',
        'Codex',
        'web',
        'Codex',
        'DevToolsActivePort',
      ),
    ],
  };
}
async function confirmPort(paths, desktop) {
  const deadline = Date.now() + 40000;
  do {
    if (desktop.exitCode !== null) break;
    for (const file of paths) {
      const endpoint = activePort(await readFile(file, 'utf8').catch(() => ''));
      if (!endpoint) continue;
      // Only the validated integer port from the two standard Codex locations
      // can be passed to this read-only Windows lookup.
      const listener = await queryWindows(
        'Get-NetTCPConnection -State Listen -LocalPort ' +
          endpoint.port +
          ' -ErrorAction Stop | Select-Object LocalAddress,OwningProcess | ConvertTo-Json -Compress',
      ).catch(() => null);
      if (
        listener?.LocalAddress === '127.0.0.1' &&
        listener.OwningProcess === desktop.pid &&
        desktop.exitCode === null
      )
        return { file, port: endpoint.port };
    }
    await pause(500);
  } while (Date.now() < deadline);
  throw Error(
    'Unable to verify the local port owner. Quit Codex completely to close debugging before retrying.',
  );
}
async function attach(look, pid, { port, file }) {
  const helper = fork(join(root, 'scripts/helper.mjs'), [], {
    cwd: root,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: [],
    env: {
      ...process.env,
      GLANCE_OWNER_PID: String(pid),
      GLANCE_PORT_PATH: file,
      GLANCE_PORT: String(port),
      GLANCE_STYLE: look,
    },
  });
  try {
    await new Promise((resolve, reject) => {
      const fail = () => {
        clearTimeout(timer);
        reject(Error('Could not connect. Quit Codex completely before retrying.'));
      };
      const timer = setTimeout(fail, 44000);
      helper.once('error', fail);
      helper.once('exit', fail);
      helper.once('message', (msg) => {
        if (msg !== 'READY') return fail();
        clearTimeout(timer);
        resolve();
      });
    });
  } finally {
    if (helper.connected) helper.disconnect();
    helper.unref();
  }
}
async function main() {
  const [action, look] = process.argv.slice(2);
  const result = await inspect();
  if (action !== '--launch') {
    console.log(
      'Read-only check / Codex ' +
        result.version +
        ' / Node ' +
        process.versions.node +
        ' / files OK / Codex open: ' +
        result.alreadyOpen,
    );
    return;
  }
  if (!['glow', 'line'].includes(look)) throw Error('Choose glow or line.');
  if (result.alreadyOpen)
    throw Error(
      'Codex is already open. Quit it completely, including the tray icon, and try again. Nothing was closed.',
    );
  console.log('  Starting Codex with a temporary local DevTools port...');
  const desktop = spawn(
    result.app,
    ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'],
    { stdio: 'ignore', detached: true, windowsHide: false, cwd: dirname(result.app) },
  );
  await once(desktop, 'spawn').catch(() => {
    throw Error('Windows could not start Codex Desktop.');
  });
  desktop.unref();
  const endpoint = await confirmPort(result.paths, desktop);
  await attach(look, desktop.pid, endpoint);
  console.log('  Codex Glance connected. Quit Codex completely to end this session.');
}
main().catch((e) => {
  console.error('  ' + e.message);
  process.exitCode = 1;
});
