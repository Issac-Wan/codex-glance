import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { paint } from '../src/renderer.mjs';
import { measure } from '../src/metrics.mjs';
import { recordSpeed } from '../src/trend.mjs';
import { mountGlance } from '../src/composer.mjs';
import { quotaGroups } from '../src/limits.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');
const verify = process.argv.includes('--check');
function output(file, body) {
  if (verify) {
    if (read(file) !== body)
      throw Error('Outdated generated file: ' + file + '. Run npm run build.');
  } else {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), body);
  }
  console.log(verify ? 'Checked' : 'Built', file);
}

// Serialize only the UI and its explicit dependencies. No Node APIs are
// shipped to the renderer. The exact same UI powers the offline preview.
const markup =
  '<style>\n' + read('src/glance.css').trimEnd() + '\n</style>\n' + read('src/glance.html').trim();
const quote = String.fromCharCode(96);
if (markup.includes(quote) || markup.includes('$' + '{') || markup.includes('\\'))
  throw Error('Unsafe static template');
const renderer = [
  '// Codex Glance · MIT · github.com/Issac-Wan/codex-glance',
  'function renderGlance(strip, data, options = {}) {',
  ...[measure, recordSpeed, paint].map((fn) => fn.toString().replaceAll('\r\n', '\n')),
  'const template = ' + quote + markup + quote + ';',
  'return paint(strip, data, options, template, measure, recordSpeed);',
  '}',
].join('\n');
if (renderer.toLowerCase().includes('</script')) throw Error('Unexpected script terminator');
const bundle = [
  '(function codexGlance(look) {',
  "'use strict';",
  renderer,
  ...[quotaGroups, mountGlance].map((fn) => fn.toString().replaceAll('\r\n', '\n')),
  'if (!document.body || window.top !== window) return false;',
  'window.__codexGlance?.dispose?.();',
  'window.__codexGlance = mountGlance(document,renderGlance,quotaGroups,look);',
  'return true;',
  '})',
].join('\n');
output('dist/glance.js', bundle + '\n');
const demo = read('demo/template.html');
const marker = '/* GLANCE_RENDERER */';
if (demo.split(marker).length !== 2) throw Error('Expected one renderer marker');
output(
  'docs/preview.html',
  demo.replace(marker, () => renderer),
);
