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
export declare const TTL_MS: Record<string, number>;
/**
 * Distinguishes true local-inference runtimes (Ollama, LM Studio, llama.cpp/vLLM) that evict on
 * VRAM pressure from local multi-provider routers (e.g. port 20128) that proxy to cloud caches.
 */
export declare function isLocalInferenceRuntime(params: {
    apiUrl?: string;
    provider?: string;
    apiFormat?: string;
}): boolean;
export declare function recordPromptCacheTurn(input: PromptCacheTurnInput): number | undefined;
/**
 * Returns the epoch-ms deadline until which the prompt cache is warm:
 * - `> 0`: warm until this epoch-ms timestamp (cold once `Date.now() >= value`).
 * - `0`: explicitly cold because of a model/route switch or compaction.
 * - `undefined`: unknown (no cache turn recorded yet) or local inference runtime.
 */
export declare function getPromptCacheWarmUntil(params: {
    conversationId: unknown;
    routeKey: string;
    compactions?: number;
    fallbackLastUsageAtMs?: number;
    fallbackCachedTokens?: number;
    fallbackSpec?: CacheSpec;
    isLocalRuntime?: boolean;
}): number | undefined;
export declare function formatCacheTimeLeft(warmUntilMs: number, nowMs?: number): string;
export declare function clearPromptCacheClock(conversationId: unknown): void;
//# sourceMappingURL=promptCacheClock.d.ts.map