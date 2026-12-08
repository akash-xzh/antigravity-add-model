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
export declare function estimatePayloadBreakdown(body: unknown): {
    systemTokens?: number;
    toolTokens?: number;
};
export declare function recordRollingThroughputSample(conversationId: unknown, outputTokens?: number, decodeMs?: number, stamp?: number): number | undefined;
export declare function appendConversationSpeedSample(conversationId: unknown, speed?: number, stamp?: number): number[] | undefined;
/** Provider generation speed, or undefined when the sample is too short to report honestly. */
export declare function tokensPerSecond(outputTokens?: number, decodeMs?: number): number | undefined;
/** Token usage and stream timing of a request the proxy generated itself (custom models). */
export declare function recordConversationUsage(conversationId: unknown, value: {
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
}): void;
/**
 * Stream timing of a native (official) generation. Its tokens come from the transcript, which the
 * language server annotates, so only the measured window is recorded here and any prior custom
 * model token counts are cleared so switching custom -> native never leaks stale counts.
 */
export declare function recordConversationTiming(conversationId: unknown, value: {
    ttftMs?: number;
    decodeMs?: number;
}): void;
export declare function getConversationUsage(conversationId: unknown): RecordedConversationUsage | undefined;
export interface CacheRegimeStats {
    regimeCacheHitPct?: number;
    cacheState?: 'warm' | 'cold';
    cacheWarmRemainingMs?: number;
}
/**
 * Tracks cumulative prompt cache hit rate for the active model/compaction regime
 * (rebasing automatically on model switch or compaction) plus warm/cold TTL status.
 */
export declare function computeCacheRegimeStats(params: {
    conversationId: unknown;
    modelName: string;
    compactions: number;
    sessionPromptTokens: number;
    sessionCachedTokens: number;
    lastCachedTokens: number;
    lastUsageAt?: number;
    now?: number;
}): CacheRegimeStats;
export interface CustomProviderErrorInfo {
    provider: string;
    model: string;
    status: number;
    message: string;
    at: number;
}
export declare function recordCustomProviderError(conversationId: unknown, info: CustomProviderErrorInfo): void;
export declare function clearCustomProviderError(conversationId: unknown): void;
export declare function getLastCustomProviderError(conversationId: unknown, now?: number): CustomProviderErrorInfo | undefined;
/** Clear cached per-conversation usage/timing (e.g. when Undo truncates transcript.jsonl). */
export declare function clearConversationUsage(conversationId: unknown): void;
//# sourceMappingURL=conversationUsage.d.ts.map