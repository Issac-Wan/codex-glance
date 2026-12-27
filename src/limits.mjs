// Adapted from mahorinpa/codex-capsule v0.4.3 (MIT). See THIRD-PARTY-NOTICES.txt.
// Accept the two schemas used by the local usage event and the desktop cache.
export function quotaGroups(limits) {
  const buckets = [];
  if (!limits || (limits.limit_id && limits.limit_id !== 'codex')) return [];
  for (const key of ['primary', 'secondary']) {
    const item = limits[key] ?? limits[key + '_window'];
    const minutes = item?.window_minutes ?? item?.limit_window_seconds / 60;
    const kind = minutes === 300 ? '5h' : minutes === 10080 ? 'weekly' : null;
    const used = item?.used_percent;
    if (
      !kind ||
      !Number.isFinite(used) ||
      used < 0 ||
      used > 100 ||
      buckets.some((b) => b.window === kind)
    )
      continue;
    const reset = item.resets_at ?? item.reset_at;
    buckets.push({
      window: kind,
      remainingFraction: 1 - used / 100,
      resetTime: Number.isFinite(reset) && reset > 0 ? reset * 1000 : null,
    });
  }
  return buckets.length ? [{ buckets }] : [];
}
