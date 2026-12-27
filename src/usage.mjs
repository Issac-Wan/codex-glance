// Based on the event formats and deduplication in Codex Capsule v0.4.3 (MIT).
// All state is per thread and in memory. Text, prompts and tool results are
// deliberately absent from the state and from the renderer payload.
import { quotaGroups } from './limits.mjs';

export const validThread = (id) =>
  typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
const modelName = (text) =>
  typeof text === 'string' && /^[a-z0-9._:/-]{1,96}$/i.test(text) ? text : '';
export function createUsage(id) {
  if (!validThread(id)) throw TypeError('Invalid thread identifier');
  return {
    id: id.toLowerCase(),
    limit: null,
    model: '',
    epoch: null,
    compactions: 0,
    last: null,
    turn: null,
    responses: new Set(),
    signature: '',
    quotaGroups: [],
    quotaAt: null,
    mismatch: false,
    recent: [],
  };
}
function setContext(state, p) {
  const model = modelName(p?.model);
  if (model && state.model && model !== state.model) {
    state.limit = null;
    state.recent = [];
    state.epoch = null;
    state.last = null;
  }
  if (model) state.model = model;
  state.limit = count(p?.model_context_window) || state.limit;
}
export function compactContext(state) {
  state.compactions++;
  state.last = null;
  state.epoch = null;
}
function usage(state, u, totals, turnTotals, response, at) {
  if (!u || count(u.input_tokens) === null) return;
  const input = u.input_tokens,
    output = count(u.output_tokens);
  if (input === 0 && !output) return;
  const signature =
    count(totals?.input_tokens) !== null && count(totals?.output_tokens) !== null
      ? totals.input_tokens + '/' + totals.output_tokens
      : '';
  // A token_usage_record can be mirrored by multiple token_count events,
  // including a late mirror in the next turn or after compaction.
  if (typeof response === 'string' && response.length <= 128 && response) {
    if (state.responses.has(response)) return;
    state.responses.add(response);
    if (state.responses.size > 128) state.responses.delete(state.responses.values().next().value);
  }
  if (signature && state.signature === signature) return;
  state.signature = signature;
  if (!state.epoch) state.epoch = { base: input, previous: 0, thinking: 0 };
  else if (state.last) {
    state.epoch.previous += state.last.output ?? 0;
    state.epoch.thinking += state.last.thinking;
  }
  const cached = count(u.cached_input_tokens);
  state.last = {
    input,
    cached: cached !== null && cached <= input ? cached : null,
    output,
    thinking: Math.min(output ?? 0, count(u.reasoning_output_tokens) ?? 0),
  };
  const turn = state.turn;
  if (!turn || turn.ended || at < turn.start) return;
  const total = count(turnTotals?.output_tokens);
  if (total !== null) turn.output = total;
  else if (output !== null) turn.output = (turn.output ?? 0) + output;
  turn.lastAt = at;
}

export function consumeEvent(state, row) {
  if (state.mismatch || !row || typeof row.payload !== 'object' || !row.payload) return;
  const p = row.payload;
  const kind = row.type === 'event_msg' || !row.type ? p.type : row.type;
  if (kind === 'session_meta') {
    if (typeof p.id !== 'string' || p.id.toLowerCase() !== state.id) state.mismatch = true;
    return;
  }
  const at = Date.parse(row.timestamp);
  if (!Number.isFinite(at)) return;
  if (
    p.thread_id != null &&
    (typeof p.thread_id !== 'string' || p.thread_id.toLowerCase() !== state.id)
  )
    return;
  if (
    p.turn_id &&
    state.turn?.id &&
    p.turn_id !== state.turn.id &&
    !['turn_started', 'task_started', 'turn_context'].includes(kind)
  )
    return;
  switch (kind) {
    case 'turn_context':
      setContext(state, p);
      break;
    case 'task_started':
    case 'turn_started':
      setContext(state, p);
      if (p.turn_id && p.turn_id === state.turn?.id) break;
      state.turn = {
        start: at,
        id: typeof p.turn_id === 'string' && p.turn_id.length <= 128 ? p.turn_id : null,
        output: null,
        lastAt: null,
        ended: false,
        ttft: null,
        duration: null,
      };
      break;
    case 'task_complete':
    case 'turn_complete':
    case 'turn_aborted': {
      const t = state.turn;
      if (!t || at < t.start || t.ended) break;
      t.ended = true;
      t.aborted = kind === 'turn_aborted';
      t.duration = (count(p.duration_ms) || at - t.start) / 1000;
      if (!t.aborted && t.output !== null && t.duration > 0) {
        state.recent.push({ turn: t.start, value: t.output / t.duration });
        if (state.recent.length > 12) state.recent.shift();
      }
      const wait = p.time_to_first_token_ms;
      if (Number.isFinite(wait) && wait >= 0) t.ttft = wait / 1000;
      break;
    }
    case 'compacted':
    case 'context_compacted':
      compactContext(state);
      break;
    case 'token_usage_record':
      setContext(state, p);
      usage(state, p.usage, p.thread_token_usage, p.turn_token_usage, p.response_id, at);
      break;
    case 'token_count':
      if (
        p.rate_limits &&
        (!p.rate_limits.limit_id || p.rate_limits.limit_id === 'codex') &&
        at >= (state.quotaAt ?? 0)
      ) {
        state.quotaGroups = quotaGroups(p.rate_limits);
        state.quotaAt = at;
      }
      if (p.info) {
        setContext(state, p.info);
        usage(state, p.info.last_token_usage, p.info.total_token_usage, null, null, at);
      }
      break;
  }
}

export function snapshot(s) {
  if (s.mismatch || !(s.last || s.turn || s.quotaAt || s.compactions)) return null;
  const t = s.turn;
  const seconds = t?.duration ?? (t?.lastAt ? (t.lastAt - t.start) / 1000 : 0);
  const generation =
    t && !t.aborted && t.output !== null && seconds > 0
      ? { output: t.output, tps: t.output / seconds, ttft: t.ttft }
      : null;
  const input = s.last?.input ?? null;
  const base = s.epoch ? Math.min(input, s.epoch.base) : null;
  const generated = s.epoch ? Math.min(input - base, s.epoch.previous) : null;
  const thinking = s.epoch ? Math.min(generated, s.epoch.thinking) : null;
  return {
    conversationId: s.id,
    model: s.model,
    contextTokens: input,
    maxContextTokens: s.limit,
    cachedIn: s.last?.cached ?? null,
    contextPending: !s.last,
    compactionCount: s.compactions,
    turn0Tokens: base,
    totalThinkingTokens: thinking,
    totalOutputTokens: s.epoch ? generated - thinking : null,
    generation,
    recent: s.recent.slice(),
    turnSpeed: t ? { userStepIndex: t.start } : null,
    requestTimingAvailable: !!generation,
    quotaGroups: s.quotaGroups,
    quotaAt: s.quotaAt,
  };
}
