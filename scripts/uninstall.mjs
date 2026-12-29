// The running Windows manager cannot delete its own executable. This worker
// accepts no paths and only removes the known files of this disabled install.
import { access, lstat, readFile, rmdir, unlink } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { createInterface } from 'node:readline';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const owned = [
  'CodexGlance.exe',
  'LICENSE',
  'THIRD-PARTY-NOTICES.txt',
  'dist/glance.js',
  'scripts/start.mjs',
  'scripts/helper.mjs',
  'src/desktop.mjs',
  'src/session.mjs',
  'src/reader.mjs',
  'src/usage.mjs',
  'src/limits.mjs',
  'src/windows.mjs',
  'scripts/uninstall.mjs',
  'settings.txt',
  'product.txt',
];
async function verify() {
  if (
    process.platform !== 'win32' ||
    !process.env.LOCALAPPDATA ||
    root.toLowerCase() !== resolve(process.env.LOCALAPPDATA, 'CodexGlance').toLowerCase()
  )
    throw Error();
  for (const dir of ['', 'scripts', 'src', 'dist']) {
    const info = await lstat(join(root, dir)).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    if (info && !info.isDirectory()) throw Error();
  }
  for (const file of owned) {
    const info = await lstat(join(root, file)).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    if (info && !info.isFile()) throw Error();
  }
  if (
    (await readFile(join(root, 'product.txt'), 'utf8')) !==
      'Codex Glance / Issac-Wan / Windows / 1' ||
    !/^off (glow|line)$/.test(await readFile(join(root, 'settings.txt'), 'utf8'))
  )
    throw Error();
}
async function main() {
  await verify();
  await access(join(root, 'CodexGlance.exe'));
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const instruction = new Promise((resolve) => {
    lines.once('line', resolve);
    lines.once('close', () => resolve(''));
  });
  console.log('READY');
  if ((await instruction) !== 'remove') return;
  lines.close();
  await verify();
  // On Windows the current working directory itself is locked.
  process.chdir(dirname(root));
  for (const relative of owned) {
    for (let attempt = 0; ; attempt++) {
      try {
        await unlink(join(root, relative));
        break;
      } catch (error) {
        if (error.code === 'ENOENT') break;
        if (attempt >= 100 || !['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
        await wait(125);
      }
    }
  }
  // Contents added by the user are left alone, even inside the app directory.
  for (const name of ['dist', 'src', 'scripts', '']) {
    for (let i = 0; i < 40; i++) {
      try {
        await rmdir(join(root, name));
        break;
      } catch (e) {
        if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) break;
        await wait(125);
      }
    }
  }
}
main().catch(() => {
  process.exitCode = 1;
});
