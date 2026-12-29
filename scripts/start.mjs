// Both modes start the verified Store application themselves. Neither can be
// pointed at a caller-provided executable, port, PID or DevTools endpoint.
import { execFile, fork, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { access, readFile, realpath } from 'node:fs/promises';
import { join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { queryWindows, isCodexOpen, launchRequest } from '../src/windows.mjs';
import { setTimeout as pause } from 'node:timers/promises';
import { activePort } from '../src/desktop.mjs';
import { createInterface } from 'node:readline';
import { runSession, sessionControl } from '../src/session.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
async function inspect(managed = false) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 4)) throw Error('Node.js 22.4 or newer is required.');
  if (process.platform !== 'win32')
    throw Error('Codex Glance requires Windows. Preview the UI in docs/preview.html.');
  for (const file of [
    'dist/glance.js',
    'scripts/helper.mjs',
    'src/desktop.mjs',
    'src/session.mjs',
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
  const alreadyOpen =
    managed ||
    (await isCodexOpen().catch(() => {
      throw Error('Cannot check whether Codex is already open.');
    }));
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
async function confirmPort(paths, desktop, control) {
  const deadline = Date.now() + 40000;
  do {
    if (desktop.exitCode !== null || control?.stopped) break;
    for (const file of paths) {
      const fingerprint = await readFile(file, 'utf8').catch(() => '');
      const endpoint = activePort(fingerprint);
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
        desktop.exitCode === null &&
        !control?.stopped &&
        (await readFile(file, 'utf8').catch(() => null)) === fingerprint
      )
        return { file, port: endpoint.port, fingerprint };
    }
    await pause(500);
  } while (Date.now() < deadline);
  throw Error(
    'Unable to verify the local port owner. Quit Codex completely to close debugging before retrying.',
  );
}
async function attach(look, pid, { port, file, fingerprint }) {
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
      GLANCE_FINGERPRINT: fingerprint,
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
async function launch(app, link) {
  const args = ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'];
  if (link) args.push(link);
  const desktop = spawn(app, args, {
    stdio: 'ignore',
    detached: true,
    windowsHide: false,
    cwd: dirname(app),
  });
  await once(desktop, 'spawn').catch(() => {
    throw Error('Windows could not start Codex Desktop.');
  });
  desktop.unref();
  return desktop;
}

// The installed launcher asks Windows to activate the registered Store app.
// Only its own short-lived companion can return an ID. Neither argv, an
// environment variable nor the command pipe can supply a target process.
async function launchRegistered(_app, link, finish = false) {
  const { stdout } = await promisify(execFile)(
    join(root, 'CodexGlance.exe'),
    finish ? ['--finish-activation'] : ['--activate-store', ...(link ? [link] : [])],
    { cwd: root, windowsHide: true, encoding: 'utf8', maxBuffer: 2048 },
  );
  const match = /^OWNED ([1-9][0-9]{0,9})$/.exec(stdout.trim());
  if (!match || Number(match[1]) > 2147483647) throw Error('Activation was not confirmed.');
  // The Windows parent holds the process handle and closes the control
  // pipe on exit. The managed connection may not outlive that pipe.
  return { pid: Number(match[1]), registered: true };
}

// The tray starts this worker before asking a new, unused instance to quit.
// Its private pipe must stay connected. EOF always disposes the UI.
export async function managed(
  result,
  {
    open = isCodexOpen,
    start = launchRegistered,
    confirm = confirmPort,
    session = runSession,
  } = {},
) {
  if (process.stdin.isTTY) throw Error('Use Codex Glance settings.');
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let control;
  const stop = () => control?.command('stop');
  lines.once('close', stop);
  process.stdout.on('error', stop);
  try {
    const request = await new Promise((resolve) => {
      const finish = (line) => {
        clearTimeout(timer);
        if (line === 'finish glow' || line === 'finish line')
          resolve({ look: line.slice(7), link: '', finish: true });
        else resolve(launchRequest(line));
      };
      const timer = setTimeout(() => finish('stop'), 20000);
      lines.once('close', () => finish('stop'));
      lines.once('line', finish);
      console.log('ARMED ' + result.app);
    });
    if (!request || lines.closed) return;
    control = sessionControl(request.look);
    lines.on('line', control.command);
    if ((await open()) !== !!request.finish || control.stopped) {
      console.log('CONFLICT');
      return;
    }
    let desktop;
    try {
      desktop = await start(result.app, request.link, !!request.finish);
    } catch (error) {
      const reason = {
        10: 'CONFLICT',
        11: 'ACTIVATION_FAILED',
        12: 'EARLY_EXIT',
        13: 'WRONG_INSTANCE',
        14: 'ARGUMENTS_MISSING',
        15: 'NOT_ENABLED',
        16: 'VERIFY_FAILED',
      }[error.code];
      console.log(reason || 'NO_REPLY');
      return;
    }
    if (desktop.registered) {
      console.log('STARTED ' + desktop.pid);
      const accepted = await new Promise((resolve) => {
        if (lines.closed || control.stopped) return resolve(false);
        const timer = setTimeout(() => finish(false), 8000);
        const finish = (ok) => {
          clearTimeout(timer);
          resolve(ok);
        };
        lines.once('close', () => finish(false));
        lines.once('line', (line) => finish(line === 'owned'));
      });
      if (!accepted || control.stopped) return;
      desktop = {
        pid: desktop.pid,
        get exitCode() {
          return control.stopped ? 1 : null;
        },
        signalCode: null,
      };
    } else console.log('STARTED');
    const endpoint = await confirm(result.paths, desktop, control);
    await session({
      ...endpoint,
      managed: true,
      alive: () => desktop.exitCode === null && desktop.signalCode === null,
      control,
      report: (status) => console.log(status),
    });
  } finally {
    lines.close();
    process.stdin.destroy();
  }
}
async function main() {
  const [action, look] = process.argv.slice(2);
  const result = await inspect(action === '--managed');
  if (action === '--managed') return managed(result);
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
  const desktop = await launch(result.app);
  const endpoint = await confirmPort(result.paths, desktop);
  await attach(look, desktop.pid, endpoint);
  console.log('  Codex Glance connected. Quit Codex completely to end this session.');
}
if (process.argv[1] && (await realpath(process.argv[1])) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error('  ' + e.message);
    process.exitCode = 1;
  });
}
