export declare function configureNativeLimits(filename: string): void;
/** Merge `models[slug].maxTokens` from the upstream (official) catalog. */
export declare function recordNativeLimits(catalog: unknown): void;
/** Exact model, name or slug; parenthesized or bare effort suffixes (e.g. "Extra High", "(Medium)", "XHigh") are normalized/ignored. */
export declare function findNativeLimit(name: unknown): number | undefined;
export declare function nativeLimitsPath(dataDirectory: string): string;
/** Test seam: drops every captured catalog limit. */
export declare function resetNativeLimits(): void;
//# sourceMappingURL=nativeLimits.d.ts.map