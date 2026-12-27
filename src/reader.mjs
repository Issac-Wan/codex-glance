// Read only the local rollout for the exact thread visible in the composer.
// Inspired by Codex Capsule v0.4.3's incremental reader (MIT).
import { open, readdir, realpath, lstat } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { homedir } from 'node:os';
import { compactContext, consumeEvent, createUsage, snapshot, validThread } from './usage.mjs';

export const sessionsPath = () =>
  join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions');
const meta = /"type"\s*:\s*"session_meta"/;
const relevant =
  /"type"\s*:\s*"(?:turn_context|turn_started|task_started|turn_aborted|task_complete|turn_complete|token_usage_record|token_count|compacted|context_compacted)"/;
const compacted = /"type"\s*:\s*"(?:compacted|context_compacted)"/;
function accept(state, bytes, complete, large) {
  if (!bytes.length) return true;
  const head = bytes.toString('utf8', 0, 640);
  if (!complete && (large || bytes.at(-1) !== 125)) return false;
  if (meta.test(head)) {
    // session_meta can also contain instructions. Only take its leading UUID.
    const id = head.match(/"id"\s*:\s*"([0-9a-f-]{36})"/i)?.[1];
    if (id) consumeEvent(state, { type: 'session_meta', payload: { id } });
    return true;
  }
  if (!relevant.test(head)) return true;
  if (large) {
    if (compacted.test(head)) compactContext(state);
    return true;
  }
  let row;
  try {
    row = JSON.parse(bytes.toString('utf8'));
  } catch {
    return complete;
  }
  consumeEvent(state, row);
  return true;
}
async function scan(file, entry, size) {
  let index = entry.offset;
  const chunk = Buffer.allocUnsafe(128 * 1024);
  let partial = Buffer.alloc(0),
    large = false;
  while (index < size) {
    const { bytesRead } = await file.read(chunk, 0, Math.min(size - index, chunk.length), index);
    if (!bytesRead) break;
    const data = chunk.subarray(0, bytesRead);
    let start = 0;
    while (start < data.length) {
      const end = data.indexOf(10, start),
        part = data.subarray(start, end < 0 ? data.length : end);
      if (!large && partial.length + part.length > 1024 * 1024) {
        // For very large compactions only the event header is useful.
        partial = Buffer.concat([partial.subarray(0, 640), part.subarray(0, 640)]).subarray(0, 640);
        large = true;
      }
      if (end < 0) {
        if (!large) partial = Buffer.concat([partial, part]);
        break;
      }
      const row = large ? partial : partial.length ? Buffer.concat([partial, part]) : part;
      accept(entry.state, row, true, large);
      entry.offset = index + end + 1;
      partial = Buffer.alloc(0);
      large = false;
      start = end + 1;
    }
    index += bytesRead;
  }
  if (partial.length && accept(entry.state, partial, false, large)) entry.offset = index;
}
function dateDirs(id) {
  const date = new Date(Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16));
  if (
    !Number.isFinite(date.valueOf()) ||
    date.getUTCFullYear() < 2022 ||
    date.getUTCFullYear() > 2100
  )
    return [];
  return [0, -1, 1].map((offset) => {
    const d = new Date(date.valueOf() + offset * 86400000);
    return d.toISOString().slice(0, 10).split('-').join(sep);
  });
}
async function locate(root, id) {
  const suffix = '-' + id + '.jsonl';
  const visited = new Set();
  const list = async (dir) => {
    const path = join(root, dir);
    const truePath = await realpath(path).catch(() => null);
    if (!truePath || relative(root, truePath) !== dir || visited.has(path)) return [];
    visited.add(path);
    return readdir(path, { withFileTypes: true }).catch(() => []);
  };
  const match = (dir, entries) => {
    const files = entries.filter(
      (e) => e.isFile() && e.name.startsWith('rollout-') && e.name.toLowerCase().endsWith(suffix),
    );
    return files.length === 1 ? join(root, dir, files[0].name) : null;
  };
  // UUIDv7 dates avoid walking old session folders on every chat switch.
  for (const dir of dateDirs(id)) {
    const file = match(dir, await list(dir));
    if (file) return file;
  }
  async function find(dir, depth) {
    const children = await list(dir);
    if (!dir || depth === 3) return match(dir, children) || (!dir ? descend() : null);
    return descend();
    async function descend() {
      for (const entry of children) {
        if (!entry.isDirectory() || !(depth === 0 ? /^\d{4}$/ : /^\d{2}$/).test(entry.name))
          continue;
        const found = await find(join(dir, entry.name), depth + 1);
        if (found) return found;
      }
      return null;
    }
  }
  return find('', 0);
}

export function createReader(directory = sessionsPath()) {
  const root = resolve(directory);
  const cache = new Map(),
    pending = new Map();
  async function load(id) {
    const base = await realpath(root);
    let entry = cache.get(id);
    if (entry?.retryAfter > Date.now()) return null;
    let path = entry?.path;
    if (!path || !(await lstat(path).catch(() => null))?.isFile()) path = await locate(base, id);
    if (!path) {
      cache.set(id, { retryAfter: Date.now() + 5000 });
      return null;
    }
    const name = relative(base, await realpath(path));
    if (!name || isAbsolute(name) || name.startsWith('..' + sep) || name !== relative(base, path))
      return null;
    const file = await open(path, 'r');
    try {
      const info = await file.stat();
      if (!info.isFile()) return null;
      if (
        entry?.path !== path ||
        entry.ino !== info.ino ||
        info.size < entry.size ||
        (info.size === entry.size && info.mtimeMs !== entry.mtimeMs)
      ) {
        entry = { path, ino: info.ino, offset: 0, state: createUsage(id) };
      }
      if (info.size !== entry.size) {
        await scan(file, entry, info.size);
        entry.size = info.size;
        entry.mtimeMs = info.mtimeMs;
        entry.snapshot = snapshot(entry.state);
      }
      cache.delete(id);
      cache.set(id, entry);
      return entry.snapshot;
    } finally {
      await file.close();
    }
  }
  return async (id) => {
    if (!validThread(id)) return null;
    const key = id.toLowerCase();
    if (!pending.has(key)) {
      const task = load(key)
        .catch(() => {
          cache.delete(key);
          return null;
        })
        .finally(() => {
          pending.delete(key);
          while (cache.size > 8) cache.delete(cache.keys().next().value);
        });
      pending.set(key, task);
    }
    return pending.get(key);
  };
}
