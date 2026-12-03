/**
 * Prompt-cache clock: tracks until when a conversation's cached prompt prefix stays warm.
 *
 * Follows two API specs rather than a fragile per-vendor table:
 * - `anthropic_spec`: requests carrying `cache_control` markers (5m default, 1h if declared/proven);
 *   reads restart the tier deadline (`at + tier`).
 * - `openai_spec`: automatic prefix caches without markers (30m floor, renewed by reads as
 *   `max(existing, at + 30m)`, 12h if proven by response usage, 24h estimated if retention requested).
 *
 * True local inference servers (Ollama / LM Studio) evict on memory pressure rather than a wall-clock
 * TTL and return `undefined`, while local API routers (such as 127.0.0.1:20128) keep full clock tracking.
 */

export type CacheSpec = 'anthropic_spec' | 'openai_spec';

export interface PromptCacheTurnInput {
  conversationId: unknown;
  routeKey: string;
  apiUrl?: string;
  provider?: string;
  apiFormat?: string;
  compactions?: number;
  hasCacheMarkers?: boolean;
  requestedTtl?: '5m' | '1h';
  retention?: string;
  readTokens?: number;
  writeTokens?: number;
  writeTiers?: Record<string, number>;
  sentAtMs?: number;
  completedAtMs?: number;
}

interface CacheClockEntry {
  routeKey: string;
  spec: CacheSpec;
  compactions: number;
  coverage: Record<string, number>; // tier -> deadline epoch ms
  guaranteedUntilMs?: number;
  estimatedUntilMs?: number;
  isLocalRuntime: boolean;
  invalidated: boolean;
  updatedAtMs: number;
}

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_CONVERSATIONS = 200;

export const TTL_MS: Record<string, number> = {
  '5m': 5 * 60 * 1000,
  '30m': 30 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '12h': 12 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
};

const OPENAI_FLOOR_TIER = '30m';
const LOCAL_RUNTIME_PORTS = new Set(['11434', '1234', '8080', '8000']);

const entries = new Map<string, CacheClockEntry>();

/**
 * Distinguishes true local-inference runtimes (Ollama, LM Studio, llama.cpp/vLLM) that evict on
 * VRAM pressure from local multi-provider routers (e.g. port 20128) that proxy to cloud caches.
 */
export function isLocalInferenceRuntime(params: {
  apiUrl?: string;
  provider?: string;
  apiFormat?: string;
}): boolean {
  const provider = (params.provider || '').toLowerCase();
  const format = (params.apiFormat || '').toLowerCase();
  if (provider === 'ollama' || format === 'ollama' || provider === 'lmstudio') return true;
  if (!params.apiUrl) return false;
  try {
    const parsed = new URL(params.apiUrl);
    const host = parsed.hostname.toLowerCase();
    const isLoopbackOrPrivate =
      host === 'localhost' ||
      host === '::1' ||
      host.startsWith('127.') ||
      host.endsWith('.local') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(?:1[6-9]|2\d|3[01])\./.test(host);
    if (!isLoopbackOrPrivate) return false;
    return LOCAL_RUNTIME_PORTS.has(parsed.port);
  } catch {
    return false;
  }
}

function provenWriteTiers(writeTiers?: Record<string, number>): string[] {
  if (!writeTiers || typeof writeTiers !== 'object') return [];
  return Object.entries(writeTiers)
    .filter(([tier, count]) => typeof count === 'number' && count > 0 && tier in TTL_MS)
    .map(([tier]) => tier)
    .sort((a, b) => TTL_MS[a] - TTL_MS[b]);
}

function normalizeRoute(routeKey: string): string {
  return String(routeKey || '').trim().toLowerCase();
}

export function recordPromptCacheTurn(input: PromptCacheTurnInput): number | undefined {
  if (typeof input.conversationId !== 'string' || !UUID.test(input.conversationId)) return undefined;
  const readTokens = Math.max(0, Math.floor(input.readTokens ?? 0));
  const writeTokens = Math.max(0, Math.floor(input.writeTokens ?? 0));
  const proven = provenWriteTiers(input.writeTiers);
  if (readTokens === 0 && writeTokens === 0 && proven.length === 0) return undefined;

  const at =
    typeof input.sentAtMs === 'number' && Number.isFinite(input.sentAtMs) && input.sentAtMs > 0
      ? input.sentAtMs
      : typeof input.completedAtMs === 'number' && Number.isFinite(input.completedAtMs) && input.completedAtMs > 0
        ? input.completedAtMs
        : Date.now();
  const routeKey = normalizeRoute(input.routeKey);
  const compactions = Math.max(0, Math.floor(input.compactions ?? 0));
  const isLocalRuntime = isLocalInferenceRuntime({
    apiUrl: input.apiUrl,
    provider: input.provider,
    apiFormat: input.apiFormat,
  });

  const hasAnthropicProven = proven.some((t) => t === '5m' || t === '1h');
  const spec: CacheSpec = input.hasCacheMarkers || hasAnthropicProven ? 'anthropic_spec' : 'openai_spec';

  const prev = entries.get(input.conversationId);
  const sameContext =
    prev !== undefined &&
    !prev.invalidated &&
    prev.spec === spec &&
    (!routeKey || !prev.routeKey || prev.routeKey === routeKey) &&
    prev.compactions === compactions;

  const coverage: Record<string, number> = {};
  if (readTokens > 0 && sameContext && prev) {
    for (const [tier, deadline] of Object.entries(prev.coverage)) {
      if (!(tier in TTL_MS) || deadline <= at) continue;
      coverage[tier] =
        spec === 'anthropic_spec'
          ? at + TTL_MS[tier]
          : Math.max(deadline, at + TTL_MS[OPENAI_FLOOR_TIER]);
    }
  }
  const carried = Object.keys(coverage).length > 0;
  if (writeTokens > 0 || proven.length > 0 || !carried) {
    const tiers =
      proven.length > 0
        ? proven
        : spec === 'anthropic_spec'
          ? [input.requestedTtl && input.requestedTtl in TTL_MS ? input.requestedTtl : '5m']
          : [OPENAI_FLOOR_TIER];
    for (const tier of tiers) {
      const deadline = at + TTL_MS[tier];
      coverage[tier] = tier in coverage ? Math.min(coverage[tier], deadline) : deadline;
    }
  }

  const deadlines = Object.values(coverage);
  const guaranteedUntilMs = deadlines.length ? Math.min(...deadlines) : undefined;
  let estimatedUntilMs: number | undefined;
  if (!isLocalRuntime && deadlines.length) {
    estimatedUntilMs = Math.max(...deadlines);
    if (input.retention && input.retention in TTL_MS) {
      estimatedUntilMs = Math.max(estimatedUntilMs, at + TTL_MS[input.retention]);
    }
    if (carried && prev?.estimatedUntilMs !== undefined) {
      estimatedUntilMs = Math.max(estimatedUntilMs, prev.estimatedUntilMs);
    }
  }

  const next: CacheClockEntry = {
    routeKey: routeKey || prev?.routeKey || '',
    spec,
    compactions,
    coverage,
    guaranteedUntilMs,
    estimatedUntilMs,
    isLocalRuntime,
    invalidated: false,
    updatedAtMs: at,
  };
  entries.set(input.conversationId, next);
  while (entries.size > MAX_CONVERSATIONS) entries.delete(entries.keys().next().value!);
  return next.estimatedUntilMs;
}

/**
 * Returns the epoch-ms deadline until which the prompt cache is warm:
 * - `> 0`: warm until this epoch-ms timestamp (cold once `Date.now() >= value`).
 * - `0`: explicitly cold because of a model/route switch or compaction.
 * - `undefined`: unknown (no cache turn recorded yet) or local inference runtime.
 */
export function getPromptCacheWarmUntil(params: {
  conversationId: unknown;
  routeKey: string;
  compactions?: number;
  fallbackLastUsageAtMs?: number;
  fallbackCachedTokens?: number;
  fallbackSpec?: CacheSpec;
  isLocalRuntime?: boolean;
}): number | undefined {
  if (typeof params.conversationId !== 'string' || !UUID.test(params.conversationId)) return undefined;
  if (params.isLocalRuntime) return undefined;

  const routeKey = normalizeRoute(params.routeKey);
  const compactions = Math.max(0, Math.floor(params.compactions ?? 0));
  const existing = entries.get(params.conversationId);

  if (existing) {
    if (existing.isLocalRuntime) return undefined;
    const routeChanged = Boolean(routeKey && existing.routeKey && routeKey !== existing.routeKey);
    const compacted = compactions > existing.compactions;
    if (routeChanged || compacted) {
      existing.invalidated = true;
      return 0;
    }
    if (existing.invalidated) return 0;
    return existing.estimatedUntilMs;
  }

  // Fallback for resumed conversations or native turns whose usage came only from transcript.jsonl.
  if (
    typeof params.fallbackCachedTokens === 'number' &&
    params.fallbackCachedTokens > 0 &&
    typeof params.fallbackLastUsageAtMs === 'number' &&
    Number.isFinite(params.fallbackLastUsageAtMs) &&
    params.fallbackLastUsageAtMs > 0
  ) {
    const spec = params.fallbackSpec ?? 'openai_spec';
    const ttl = spec === 'anthropic_spec' ? TTL_MS['5m'] : TTL_MS[OPENAI_FLOOR_TIER];
    return params.fallbackLastUsageAtMs + ttl;
  }

  return undefined;
}

export function formatCacheTimeLeft(warmUntilMs: number, nowMs = Date.now()): string {
  const remainingSec = Math.floor((warmUntilMs - nowMs) / 1000);
  if (remainingSec < 60) return '<1m';
  const totalMin = Math.floor(remainingSec / 60);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

export function clearPromptCacheClock(conversationId: unknown): void {
  if (typeof conversationId !== 'string') return;
  entries.delete(conversationId);
}
