/**
 * Process-local last provider usage and stream timing per conversation. This is only a fallback
 * for the context pill: `inputTokens` stores total prompt tokens (already including cached prompt
 * tokens for OpenAI, Anthropic, and Google), while `cachedTokens` tracks the cached subset.
 * No prompts or credentials are stored.
 */
import { clearPromptCacheClock, recordPromptCacheTurn } from './promptCacheClock';

export interface RecordedConversationUsage {
  /** Total prompt tokens (already includes cachedTokens). */
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  /** False for timing-only native stream entries whose token counts come from transcript.jsonl. */
  hasTokens?: boolean;
  /** Time from the upstream request to the first content chunk. */
  ttftMs?: number;
  /** Decode window only: first content chunk to last, excluding time to first token. */
  decodeMs?: number;
  /** Recent valid tokens/sec samples for the in-card sparkline (up to 10). */
  speedHistory?: number[];
  /** Estimated system prompt token size from the outgoing request payload. */
  systemTokens?: number;
  /** Estimated tool definition token size from the outgoing request payload. */
  toolTokens?: number;
  updatedAt: number;
}

export function estimatePayloadBreakdown(body: unknown): { systemTokens?: number; toolTokens?: number } {
  if (!body || typeof body !== 'object') return {};
  const raw = body as Record<string, unknown>;
  const inner = raw.request && typeof raw.request === 'object' ? (raw.request as Record<string, unknown>) : raw;
  const sys = inner.systemInstruction ?? inner.system_instruction ?? inner.system;
  const tools = inner.tools;
  let systemTokens: number | undefined;
  let toolTokens: number | undefined;
  try {
    if (sys !== undefined && sys !== null) {
      const len = typeof sys === 'string' ? sys.length : JSON.stringify(sys).length;
      if (len > 0) systemTokens = Math.ceil(len / 4);
    }
    if (Array.isArray(tools) && tools.length > 0) {
      const len = JSON.stringify(tools).length;
      if (len > 0) toolTokens = Math.ceil(len / 4);
    }
  } catch {
    /* ignore circular/unserializable payloads */
  }
  return {
    ...(systemTokens !== undefined ? { systemTokens } : {}),
    ...(toolTokens !== undefined ? { toolTokens } : {}),
  };
}

const MAX_CONVERSATIONS = 200;
const MAX_SPEED_SAMPLES = 10;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
// A sub-50ms decode or a single-token jitter has no meaningful decode interval to divide by.
const MIN_DECODE_MS = 50;
const MIN_OUTPUT_TOKENS = 2;
const usage = new Map<string, RecordedConversationUsage>();
const speedSamples = new Map<string, { lastTimestamp: number; values: number[] }>();
/** Aligned 10-call rolling deques for sum(outputs)/sum(durations) throughput. */
const rollingHistory = new Map<string, { lastTimestamp: number; samples: Array<{ outputTokens: number; decodeMs: number }> }>();

export function recordRollingThroughputSample(
  conversationId: unknown,
  outputTokens?: number,
  decodeMs?: number,
  stamp = Date.now(),
): number | undefined {
  if (typeof conversationId !== 'string' || !UUID.test(conversationId)) return undefined;
  let bucket = rollingHistory.get(conversationId);
  if (
    typeof outputTokens === 'number' &&
    typeof decodeMs === 'number' &&
    Number.isFinite(outputTokens) &&
    Number.isFinite(decodeMs) &&
    outputTokens >= MIN_OUTPUT_TOKENS &&
    decodeMs >= MIN_DECODE_MS
  ) {
    if (!bucket) {
      bucket = { lastTimestamp: 0, samples: [] };
      rollingHistory.set(conversationId, bucket);
      while (rollingHistory.size > MAX_CONVERSATIONS) rollingHistory.delete(rollingHistory.keys().next().value!);
    }
    if (stamp !== bucket.lastTimestamp) {
      bucket.lastTimestamp = stamp;
      bucket.samples.push({ outputTokens, decodeMs });
      if (bucket.samples.length > MAX_SPEED_SAMPLES) bucket.samples.shift();
    }
  }
  if (!bucket || !bucket.samples.length) return undefined;
  let totalTokens = 0;
  let totalMs = 0;
  for (const s of bucket.samples) {
    totalTokens += s.outputTokens;
    totalMs += s.decodeMs;
  }
  if (totalMs <= 0) return undefined;
  const tps = (totalTokens * 1000) / totalMs;
  return Number.isFinite(tps) && tps > 0 && tps < 1e6 ? tps : undefined;
}

export function appendConversationSpeedSample(conversationId: unknown, speed?: number, stamp = Date.now()): number[] | undefined {
  if (typeof conversationId !== 'string' || !UUID.test(conversationId)) return undefined;
  let bucket = speedSamples.get(conversationId);
  if (typeof speed === 'number' && Number.isFinite(speed) && speed > 0) {
    if (!bucket) {
      bucket = { lastTimestamp: 0, values: [] };
      speedSamples.set(conversationId, bucket);
      while (speedSamples.size > MAX_CONVERSATIONS) speedSamples.delete(speedSamples.keys().next().value!);
    }
    if (stamp !== bucket.lastTimestamp) {
      bucket.lastTimestamp = stamp;
      bucket.values.push(Math.round(speed * 10) / 10);
      if (bucket.values.length > MAX_SPEED_SAMPLES) bucket.values.shift();
    }
  }
  return bucket && bucket.values.length > 0 ? [...bucket.values] : undefined;
}

/** Provider generation speed, or undefined when the sample is too short to report honestly. */
export function tokensPerSecond(outputTokens?: number, decodeMs?: number): number | undefined {
  if (typeof outputTokens !== 'number' || typeof decodeMs !== 'number') return undefined;
  if (!Number.isFinite(outputTokens) || !Number.isFinite(decodeMs)) return undefined;
  if (outputTokens < MIN_OUTPUT_TOKENS || decodeMs < MIN_DECODE_MS) return undefined;
  return (outputTokens * 1000) / decodeMs;
}

const timing = (value: { ttftMs?: number; decodeMs?: number }) => ({
  ...(typeof value.ttftMs === 'number' && Number.isFinite(value.ttftMs) && value.ttftMs > 0
    ? { ttftMs: value.ttftMs }
    : {}),
  ...(typeof value.decodeMs === 'number' && Number.isFinite(value.decodeMs) && value.decodeMs >= MIN_DECODE_MS
    ? { decodeMs: value.decodeMs }
    : {}),
});

function store(conversationId: string, entry: RecordedConversationUsage): void {
  usage.delete(conversationId);
  usage.set(conversationId, entry);
  while (usage.size > MAX_CONVERSATIONS) usage.delete(usage.keys().next().value!);
}

/** Token usage and stream timing of a request the proxy generated itself (custom models). */
export function recordConversationUsage(
  conversationId: unknown,
  value: {
    inputTokens?: number;
    cachedTokens?: number;
    outputTokens?: number;
    cacheWriteTokens?: number;
    cacheWriteTiers?: Record<string, number>;
    ttftMs?: number;
    decodeMs?: number;
    routeKey?: string;
    apiUrl?: string;
    provider?: string;
    apiFormat?: string;
    hasCacheMarkers?: boolean;
    systemTokens?: number;
    toolTokens?: number;
  },
): void {
  if (typeof conversationId !== 'string' || !UUID.test(conversationId)) return;
  if (value.inputTokens === undefined && value.outputTokens === undefined) return;
  const now = Date.now();
  const measured = timing(value);
  const outTokens = Math.max(0, value.outputTokens ?? 0);
  const cachedTokens = Math.max(0, value.cachedTokens ?? 0);
  const cacheWriteTokens = Math.max(0, value.cacheWriteTokens ?? 0);
  const speed = tokensPerSecond(outTokens, measured.decodeMs);
  const history = appendConversationSpeedSample(conversationId, speed, now);
  recordRollingThroughputSample(conversationId, outTokens, measured.decodeMs, now);
  if (cachedTokens > 0 || cacheWriteTokens > 0 || (value.cacheWriteTiers && Object.keys(value.cacheWriteTiers).length > 0)) {
    recordPromptCacheTurn({
      conversationId,
      routeKey: value.routeKey || '',
      apiUrl: value.apiUrl,
      provider: value.provider,
      apiFormat: value.apiFormat,
      hasCacheMarkers: value.hasCacheMarkers,
      readTokens: cachedTokens,
      writeTokens: cacheWriteTokens,
      writeTiers: value.cacheWriteTiers,
      sentAtMs: now,
      completedAtMs: now,
    });
  }
  store(conversationId, {
    inputTokens: Math.max(0, value.inputTokens ?? 0),
    cachedTokens,
    outputTokens: outTokens,
    hasTokens: true,
    ...measured,
    ...(history ? { speedHistory: history } : {}),
    ...(typeof value.systemTokens === 'number' && value.systemTokens > 0 ? { systemTokens: value.systemTokens } : {}),
    ...(typeof value.toolTokens === 'number' && value.toolTokens > 0 ? { toolTokens: value.toolTokens } : {}),
    updatedAt: now,
  });
}

/**
 * Stream timing of a native (official) generation. Its tokens come from the transcript, which the
 * language server annotates, so only the measured window is recorded here and any prior custom
 * model token counts are cleared so switching custom -> native never leaks stale counts.
 */
export function recordConversationTiming(
  conversationId: unknown,
  value: { ttftMs?: number; decodeMs?: number },
): void {
  if (typeof conversationId !== 'string' || !UUID.test(conversationId)) return;
  const measured = timing(value);
  if (measured.ttftMs === undefined && measured.decodeMs === undefined) return;
  store(conversationId, {
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    hasTokens: false,
    ...measured,
    updatedAt: Date.now(),
  });
}

export function getConversationUsage(conversationId: unknown): RecordedConversationUsage | undefined {
  if (typeof conversationId !== 'string') return undefined;
  return usage.get(conversationId);
}

export interface CacheRegimeStats {
  regimeCacheHitPct?: number;
  cacheState?: 'warm' | 'cold';
  cacheWarmRemainingMs?: number;
}

const CACHE_WARM_WINDOW_MS = 5 * 60 * 1000;
const cacheRegimes = new Map<
  string,
  {
    modelName: string;
    compactions: number;
    basePrompt: number;
    baseCached: number;
    lastCacheHitAt?: number;
  }
>();

/**
 * Tracks cumulative prompt cache hit rate for the active model/compaction regime
 * (rebasing automatically on model switch or compaction) plus warm/cold TTL status.
 */
export function computeCacheRegimeStats(params: {
  conversationId: unknown;
  modelName: string;
  compactions: number;
  sessionPromptTokens: number;
  sessionCachedTokens: number;
  lastCachedTokens: number;
  lastUsageAt?: number;
  now?: number;
}): CacheRegimeStats {
  if (typeof params.conversationId !== 'string' || !UUID.test(params.conversationId)) return {};
  const now = params.now ?? Date.now();
  const modelName = params.modelName.trim().toLowerCase();
  const compactions = Math.max(0, Math.floor(params.compactions || 0));
  const curPrompt = Math.max(0, Math.floor(params.sessionPromptTokens || 0));
  const curCached = Math.max(0, Math.floor(params.sessionCachedTokens || 0));
  const lastCached = Math.max(0, Math.floor(params.lastCachedTokens || 0));

  let state = cacheRegimes.get(params.conversationId);
  if (!state) {
    state = {
      modelName,
      compactions,
      basePrompt: 0,
      baseCached: 0,
    };
    cacheRegimes.set(params.conversationId, state);
    while (cacheRegimes.size > MAX_CONVERSATIONS) cacheRegimes.delete(cacheRegimes.keys().next().value!);
  } else if (
    (modelName && state.modelName && modelName !== state.modelName) ||
    compactions !== state.compactions ||
    curPrompt < state.basePrompt ||
    curCached < state.baseCached
  ) {
    state.modelName = modelName || state.modelName;
    state.compactions = compactions;
    state.basePrompt = curPrompt;
    state.baseCached = curCached;
  } else if (modelName && !state.modelName) {
    state.modelName = modelName;
  }

  if (lastCached > 0 || curCached > state.baseCached) {
    const stamp = typeof params.lastUsageAt === 'number' && params.lastUsageAt > 0 ? params.lastUsageAt : now;
    if (!state.lastCacheHitAt || stamp > state.lastCacheHitAt) {
      state.lastCacheHitAt = stamp;
    }
  }

  const out: CacheRegimeStats = {};
  const deltaPrompt = curPrompt - state.basePrompt;
  const deltaCached = curCached - state.baseCached;
  if (deltaPrompt > 0 && deltaCached > 0) {
    out.regimeCacheHitPct = Math.round(Math.max(0, Math.min(100, (deltaCached / deltaPrompt) * 100)));
  }

  if (state.lastCacheHitAt !== undefined) {
    const elapsed = Math.max(0, now - state.lastCacheHitAt);
    if (elapsed < CACHE_WARM_WINDOW_MS) {
      out.cacheState = 'warm';
      out.cacheWarmRemainingMs = CACHE_WARM_WINDOW_MS - elapsed;
    } else {
      out.cacheState = 'cold';
    }
  }
  return out;
}

export interface CustomProviderErrorInfo {
  provider: string;
  model: string;
  status: number;
  message: string;
  at: number;
}

const CUSTOM_ERROR_TTL_MS = 90_000;
const customErrorsByConv = new Map<string, CustomProviderErrorInfo>();
let latestGlobalCustomError: CustomProviderErrorInfo | undefined;

export function recordCustomProviderError(conversationId: unknown, info: CustomProviderErrorInfo): void {
  latestGlobalCustomError = info;
  if (typeof conversationId === 'string' && UUID.test(conversationId)) {
    customErrorsByConv.set(conversationId, info);
    while (customErrorsByConv.size > MAX_CONVERSATIONS) {
      customErrorsByConv.delete(customErrorsByConv.keys().next().value!);
    }
  }
}

export function clearCustomProviderError(conversationId: unknown): void {
  if (typeof conversationId === 'string' && UUID.test(conversationId)) {
    customErrorsByConv.delete(conversationId);
  }
}

export function getLastCustomProviderError(conversationId: unknown, now = Date.now()): CustomProviderErrorInfo | undefined {
  if (typeof conversationId === 'string' && UUID.test(conversationId)) {
    const convErr = customErrorsByConv.get(conversationId);
    if (convErr && now - convErr.at <= CUSTOM_ERROR_TTL_MS) return convErr;
  }
  if (latestGlobalCustomError && now - latestGlobalCustomError.at <= CUSTOM_ERROR_TTL_MS) {
    return latestGlobalCustomError;
  }
  return undefined;
}

/** Clear cached per-conversation usage/timing (e.g. when Undo truncates transcript.jsonl). */
export function clearConversationUsage(conversationId: unknown): void {
  if (typeof conversationId !== 'string') return;
  usage.delete(conversationId);
  speedSamples.delete(conversationId);
  rollingHistory.delete(conversationId);
  cacheRegimes.delete(conversationId);
  customErrorsByConv.delete(conversationId);
  clearPromptCacheClock(conversationId);
}
