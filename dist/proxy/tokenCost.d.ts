/**
 * Per-1M-token USD list-price estimator.
 * Strips provider prefixes, `-free`/`:free` suffixes, and effort labels so
 * free/custom endpoints still show what their token usage would cost at list rates.
 */
export interface TokenPriceRate {
    /** USD per 1M uncached input tokens. */
    input: number;
    /** USD per 1M output tokens. */
    output: number;
    /** USD per 1M cached input read tokens. */
    cacheRead: number;
}
export interface TokenCostEstimate {
    modelKey: string;
    sessionCostUsd: number;
    lastTurnCostUsd?: number;
    cacheSavedUsd: number;
}
export declare function normalizePricingModelName(name: string): string;
export declare function findTokenPriceRate(modelName: string): {
    key: string;
    rate: TokenPriceRate;
} | undefined;
export declare function estimateSessionTokenCost(params: {
    modelName: string;
    sessionInputTokens?: number;
    sessionCachedTokens?: number;
    sessionOutputTokens?: number;
    lastInputTokens?: number;
    lastCachedTokens?: number;
    lastOutputTokens?: number;
}): TokenCostEstimate | undefined;
//# sourceMappingURL=tokenCost.d.ts.map