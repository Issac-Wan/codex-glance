// Pure projection of a Glance snapshot. Keep the renderer free of Node APIs.
export function measure(data, now = Date.now()) {
  const nonnegative = (value) => Number.isFinite(value) && value >= 0;
  const count = (value) => Number.isSafeInteger(value) && value >= 0;
  const compact = (value) =>
    !nonnegative(value)
      ? '—'
      : value >= 1e6
        ? +(value / 1e6).toFixed(1) + 'M'
        : value >= 1000
          ? +(value / 1000).toFixed(1) + 'k'
          : String(Math.round(value));
  const digits = (number) => (number === null ? '—' : number.toLocaleString('en-US'));
  const percent = (fraction) => Math.round(Math.max(0, Math.min(1, fraction)) * 100);

  // Both counters below describe the same request.
  // Never divide a request-level cache read by a session total or model limit.
  const input =
    !data.contextPending && !data.contextEstimated && count(data.contextTokens)
      ? data.contextTokens
      : null;
  const cached = input > 0 && count(data.cachedIn) && data.cachedIn <= input ? data.cachedIn : null;
  const hitRate = cached === null ? null : (cached / input) * 100;
  const cache = {
    rate: hitRate,
    label: hitRate === null ? '—' : hitRate.toFixed(1) + '%',
    hit: digits(cached),
    miss: digits(cached === null ? null : input - cached),
    total: digits(input),
  };
  const limit = data.maxContextTokens;
  const hasWindow = input !== null && count(limit) && limit > 0;
  const used = hasWindow ? percent(input / limit) : null;
  const hasParts =
    hasWindow && [data.turn0Tokens, data.totalThinkingTokens, data.totalOutputTokens].every(count);
  const first = hasParts ? Math.min(input, data.turn0Tokens) : 0;
  const generated = hasParts
    ? Math.min(input - first, data.totalThinkingTokens + data.totalOutputTokens)
    : 0;
  const sizes = hasParts ? [first, input - first - generated, generated] : [input || 0, 0, 0];
  const context = {
    used,
    label: used === null ? '—' : used + '%',
    summary: hasWindow ? compact(input) + ' / ' + compact(limit) : '等待读数',
    compactions: count(data.compactionCount) ? data.compactionCount + ' 次' : '—',
    parts: sizes.map((value, i) => ({
      width: hasWindow ? (100 * value) / Math.max(limit, input) : 0,
      label: ['初始 ', '读取 ', '生成 '][i] + (hasParts ? compact(value) : '—'),
    })),
  };

  const generation =
    data.requestTimingAvailable === false ? null : data.generation || data.turnSpeed?.generation;
  const tps = nonnegative(generation?.tps) ? generation.tps : null;
  const speed = {
    tps,
    label: tps === null ? '—' : tps.toFixed(1),
    ttft: nonnegative(generation?.ttft) ? generation.ttft.toFixed(1) + ' s' : '—',
    output: compact(generation?.output),
    turn:
      data.turnSpeed?.userStepIndex ?? data.turnMetrics?.startedAtMs ?? generation?.requestIndex,
  };
  const remainingTime = (time) => {
    if (!nonnegative(time)) return '暂无重置时间';
    const minutes = Math.ceil((time - now) / 60000);
    if (minutes <= 0) return '已到重置时间，等待读数';
    const d = Math.floor(minutes / 1440),
      h = Math.floor(minutes / 60) % 24,
      m = minutes % 60;
    return (
      [d && d + ' 天', h && h + ' 小时', m && m + ' 分'].filter(Boolean).slice(0, 2).join(' ') +
      '后重置'
    );
  };
  const windows =
    !data.hideQuota && Array.isArray(data.quotaGroups)
      ? data.quotaGroups.flatMap((g) => (Array.isArray(g?.buckets) ? g.buckets : []))
      : [];
  const stale = !!(
    data.quotaStaleAt ||
    data.quotaPaused ||
    (nonnegative(data.quotaAt) && data.quotaAt > 0 && now - data.quotaAt > 600000)
  );
  const quota = ['5h', 'weekly'].map((key, i) => {
    const b = windows.find((row) => row?.window === key && nonnegative(row.remainingFraction));
    if (!b) return null;
    const expired = nonnegative(b.resetTime) && b.resetTime <= now;
    const value = expired || stale ? null : percent(b.remainingFraction);
    return {
      value,
      label: value === null ? '—' : value + '%',
      title: i ? '每周' : '5 小时',
      reset: stale && !expired ? '读数已过期，等待刷新' : remainingTime(b.resetTime),
    };
  });
  return { context, cache, speed, quota };
}
