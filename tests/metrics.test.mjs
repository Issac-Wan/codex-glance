import test from 'node:test';
import assert from 'node:assert/strict';
import { measure } from '../src/metrics.mjs';
import { recordSpeed } from '../src/trend.mjs';

const request = {
  contextTokens: 97300,
  cachedIn: 94186,
  maxContextTokens: 256000,
  conversationUsage: { cacheRead: 1024, uncached: 1024 },
  generation: { output: 2600, tps: 86.4, ttft: 1.8 },
};
test('The cache denominator is the most recent input, including hits', () => {
  const { cache, context, speed } = measure(request);
  assert.equal(context.label, '38%');
  assert.equal(cache.label, '96.8%');
  assert.equal(cache.hit, '94,186');
  assert.equal(cache.miss, '3,114');
  assert.equal(cache.total, '97,300');
  assert.equal(speed.label, '86.4');
  assert.equal(speed.ttft, '1.8 s');
});
test('No model limit is needed to report a cache hit', () => {
  assert.equal(measure({ contextTokens: 400, cachedIn: 1 }).cache.label, '0.3%');
  assert.equal(measure({ contextTokens: 1024, cachedIn: 0 }).cache.label, '0.0%');
  assert.equal(measure({ contextTokens: 1024, cachedIn: 1024 }).cache.label, '100.0%');
});
test('Unavailable or inconsistent cache data never becomes a fabricated hit', () => {
  for (const fields of [
    { contextTokens: 0 },
    { cachedIn: null },
    { cachedIn: NaN },
    { cachedIn: -1 },
    { cachedIn: 97301 },
    { cachedIn: '20' },
    { contextEstimated: true },
    { contextPending: true },
  ]) {
    const { cache } = measure({ ...request, ...fields });
    assert.equal(cache.label, '—');
    assert.equal(cache.miss, '—');
    assert.equal(cache.rate, null);
  }
});
test('Context composition is bounded even if the window is exceeded', () => {
  const { context } = measure({
    contextTokens: 110,
    maxContextTokens: 100,
    turn0Tokens: 40,
    totalOutputTokens: 10,
    totalThinkingTokens: 30,
  });
  assert.equal(context.label, '100%');
  assert.deepEqual(
    context.parts.map((p) => p.label),
    ['初始 40', '读取 30', '生成 40'],
  );
  assert(Math.abs(context.parts.reduce((sum, p) => sum + p.width, 0) - 100) < 0.001);
});
test('Quota windows are identified by name and zero is preserved', () => {
  const both = {
    quotaGroups: [
      {
        buckets: [
          { window: 'weekly', remainingFraction: 0.61, resetTime: 1000 + 78 * 3600000 },
          { window: '5h', remainingFraction: 0, resetTime: 181000 },
        ],
      },
    ],
  };
  const [short, week] = measure(both, 1000).quota;
  assert.equal(week.label, '61%');
  assert.equal(week.reset, '3 天 6 小时后重置');
  assert.equal(short.label, '0%');
  assert.equal(short.reset, '3 分后重置');
  assert.equal(measure(both, 181000).quota[0].value, null);
  assert.equal(measure({ ...both, quotaAt: 1 }, 700000).quota[1].value, null);
  assert.deepEqual(measure({ ...both, hideQuota: true }).quota, [null, null]);
  const solo = measure(
    { quotaGroups: [{ buckets: [both.quotaGroups[0].buckets[0]] }] },
    1000,
  ).quota;
  assert.equal(solo[0], null);
  assert.equal(solo[1].value, 61);
});
test('Timing may be unavailable and a true zero TTFT remains valid', () => {
  assert.equal(measure({ ...request, requestTimingAvailable: false }).speed.label, '—');
  assert.equal(measure({ generation: { ttft: 0 } }).speed.ttft, '0.0 s');
});
test('A changing turn is counted once, and at most twelve turns are kept', () => {
  const samples = [];
  assert.equal(recordSpeed(samples, { turn: 10, tps: 5 }), null);
  assert.equal(recordSpeed(samples, { turn: 10, tps: 6 }), null);
  for (let turn = 11; turn <= 26; turn++) recordSpeed(samples, { turn, tps: 6 });
  const paths = recordSpeed(samples, { turn: 26, tps: null });
  assert.equal(samples.length, 12);
  assert.equal(samples[0].turn, 15);
  assert.equal(paths.large.end, 21.5);
  assert(!paths.small.d.includes('NaN'));
});
