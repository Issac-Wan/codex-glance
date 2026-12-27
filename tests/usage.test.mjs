import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, appendFile, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReader } from '../src/reader.mjs';
import { createUsage, consumeEvent, snapshot } from '../src/usage.mjs';
import { measure } from '../src/metrics.mjs';
import { quotaGroups } from '../src/limits.mjs';

const id = '00000000-1111-4222-8333-000000000123';
const other = '00000000-1111-4222-8333-000000000124';
const event = (type, seconds, fields = {}) => ({
  timestamp: new Date(1800000000000 + seconds * 1000).toISOString(),
  type: 'event_msg',
  payload: { type, ...fields },
});
const counts = (input = 1000, cached = 750, output = 100) => ({
  input_tokens: input,
  cached_input_tokens: cached,
  output_tokens: output,
  reasoning_output_tokens: 15,
});
const count = (time, usage, totals = usage) =>
  event('token_count', time, {
    info: { last_token_usage: usage, total_token_usage: totals, model_context_window: 10000 },
  });
const started = event('task_started', 0, { turn_id: 'first', model: 'test' });
const record = event('token_usage_record', 2, {
  thread_id: id,
  usage: counts(),
  thread_token_usage: counts(),
  turn_token_usage: counts(),
  response_id: 'test-response',
});

test('Counts a usage record only once, including a delayed token_count mirror', () => {
  const s = createUsage(id);
  for (const row of [started, record, record, count(3, counts())]) consumeEvent(s, row);
  assert.equal(snapshot(s).generation.tps, 50);
  consumeEvent(s, count(4, counts(1300, 1024, 80), counts(2300, 1774, 180)));
  consumeEvent(s, event('task_complete', 7, { duration_ms: 6000, time_to_first_token_ms: 700 }));
  const d = snapshot(s);
  assert.equal(d.generation.tps, 30);
  assert.equal(d.generation.ttft, 0.7);
  assert.equal(d.generation.output, 180);
  assert.deepEqual(
    [d.contextTokens, d.cachedIn, d.turn0Tokens, d.totalOutputTokens, d.totalThinkingTokens],
    [1300, 1024, 1000, 85, 15],
  );
  consumeEvent(s, event('turn_started', 12, { turn_id: 'next' }));
  consumeEvent(s, count(14, counts(1300, 1024, 80), counts(2300, 1774, 180)));
  assert.equal(snapshot(s).generation, null);
});
test('No plausible cache value is invented for bad, missing or post-compaction input', () => {
  const s = createUsage(id);
  consumeEvent(s, started);
  consumeEvent(s, count(1, { input_tokens: 1400, output_tokens: 90 }));
  assert.equal(measure(snapshot(s)).cache.label, '—');
  consumeEvent(s, count(2, counts(2000, 2100)));
  assert.equal(snapshot(s).cachedIn, null);
  consumeEvent(s, count(3, counts(2200, 0)));
  assert.equal(measure(snapshot(s)).cache.label, '0.0%');
  consumeEvent(s, event('context_compacted', 4));
  consumeEvent(s, count(5, counts(2200, 0)));
  assert.equal(snapshot(s).compactionCount, 1);
  assert.equal(measure(snapshot(s)).cache.label, '—');
  consumeEvent(s, count(6, counts(350, 220)));
  assert.equal(snapshot(s).turn0Tokens, 350);
});
test('Rejects a different thread, mismatched metadata and malformed IDs', () => {
  const s = createUsage(id);
  consumeEvent(s, { ...record, payload: { ...record.payload, thread_id: other } });
  assert.equal(snapshot(s), null);
  consumeEvent(s, count(2, counts(250)));
  consumeEvent(s, event('session_meta', 1, { id: other }));
  assert.equal(snapshot(s), null);
  assert.throws(() => createUsage('../not-a-thread'));
});
test('Both limit formats respect window duration, expiry times and product scope', () => {
  const limits = {
    primary_window: { limit_window_seconds: 604800, used_percent: 39, reset_at: 1800000300 },
    secondary: { window_minutes: 300, used_percent: 6, resets_at: 1800000100 },
  };
  const groups = quotaGroups(limits);
  assert.deepEqual(
    measure({ quotaGroups: groups }, 1800000000000).quota.map((q) => q.label),
    ['94%', '61%'],
  );
  assert.deepEqual(quotaGroups({ ...limits, limit_id: 'unrelated' }), []);
  assert.deepEqual(quotaGroups({ primary: { window_minutes: 2, used_percent: 5 } }), []);
  assert.deepEqual(
    quotaGroups({ secondary_window: { limit_window_seconds: 18000, used_percent: -1 } }),
    [],
  );
  const s = createUsage(id);
  consumeEvent(s, event('token_count', 0, { rate_limits: limits }));
  assert.equal(snapshot(s).quotaGroups[0].buckets.length, 2);
});

async function fixture(run) {
  const dir = await mkdtemp(join(tmpdir(), 'glance-data-'));
  const year = join(dir, '2027'),
    month = join(year, '01'),
    day = join(month, '15');
  const path = join(day, 'rollout-2027-01-15T00-00-00-' + id + '.jsonl');
  try {
    await mkdir(day, { recursive: true });
    await writeFile(path, JSON.stringify(event('session_meta', 0, { id })) + '\n');
    await run(createReader(dir), path);
  } finally {
    await unlink(path);
    for (const folder of [day, month, year, dir]) await rmdir(folder);
  }
}
test('Incremental reader handles partial lines, huge content, compaction, rewrites and cache isolation', async () => {
  await fixture(async (read, path) => {
    const secret = 'not-a-metric';
    const first = JSON.stringify(count(2, counts()));
    await appendFile(
      path,
      [
        JSON.stringify(started),
        JSON.stringify(event('user_message', 1, { message: secret.repeat(140000) })),
        first.slice(0, 70),
      ].join('\n'),
    );
    assert.equal((await read(id)).contextTokens, null);
    await appendFile(path, first.slice(70));
    const [a, b] = await Promise.all([read(id), read(id)]);
    assert.equal(a.contextTokens, 1000);
    assert.equal(a.cachedIn, 750);
    assert.equal(a, b);
    assert.equal(JSON.stringify(a).includes(secret), false);
    assert.equal(await read(other), null);
    assert.equal(await read('bad'), null);
    await appendFile(
      path,
      '\n' + JSON.stringify(event('compacted', 3, { text: secret.repeat(100000) })) + '\n',
    );
    assert.equal((await read(id)).compactionCount, 1);
    assert.equal((await read(id)).contextTokens, null);
    await appendFile(path, JSON.stringify(count(4, counts(220, 80))) + '\n');
    assert.equal((await read(id)).contextTokens, 220);
    await writeFile(path, JSON.stringify(event('session_meta', 0, { id: other })) + '\n' + first);
    assert.equal(await read(id), null);
  });
});
test('Reopening a conversation restores up to twelve completed speeds, scoped to the model', () => {
  const state = createUsage(id);
  for (let i = 1; i <= 15; i++) {
    consumeEvent(state, event('turn_started', i * 10, { model: 'test' }));
    consumeEvent(state, count(i * 10 + 1, counts(1000 + i, 40, i * 10)));
    consumeEvent(
      state,
      event(i === 15 ? 'turn_aborted' : 'turn_complete', i * 10 + 2, { duration_ms: 2000 }),
    );
  }
  const speeds = snapshot(state).recent;
  assert.equal(speeds.length, 12);
  assert.equal(speeds[0].value, 15);
  assert.equal(speeds.at(-1).value, 70);
  consumeEvent(state, event('turn_started', 160, { model: 'next-model' }));
  assert.deepEqual(snapshot(state).recent, []);
});
