/**
 * Model Health Checker for Antigravity Proxy.
 * Performs lightweight, paced ping/health checks on custom model endpoints
 * and dynamically manages status signals (🟢 / 🔴) in the IDE and web panel.
 *
 * Designed to prevent rate-limiting ("mash requests") via:
 * 1. Endpoint deduplication (models sharing the same API key and URL share 1 ping).
 * 2. Concurrency limiting and request pacing.
 * 3. Persistent disk caching so health state survives restarts.
 * 4. Live updates during chat (success -> green, error -> red).
 */
import type { CustomModel } from '../proxy';
export type ModelHealthStatus = 'healthy' | 'slow' | 'unhealthy' | 'cooldown';
export interface ModelHealthResult {
    status: ModelHealthStatus;
    statusCode?: number;
    latencyMs?: number;
    error?: string;
    checkedAt: number;
}
export declare function recordRecentModel(modelName: string, persist?: boolean): void;
export declare function isRecentModel(modelName: string): boolean;
export declare function getRecentModels(): string[];
/**
 * Sorts custom models:
 * 1. Starred / recently used models at the top (most recent first).
 * 2. Healthy models next (fastest latency first).
 * 3. Slow models next.
 * 4. Cooldown models next.
 * 5. Unhealthy / offline models last.
 */
export declare function sortCustomModels<T extends {
    name: string;
}>(models: T[]): T[];
export type ContextCardStyle = 'obsidian' | 'hud' | 'prism' | 'bento' | 'precision';
export type ModelSelectorColumns = 1 | 2 | 3;
export type ModelSelectorGridStyle = 'clean' | 'pill' | 'divider';
export type ModelSelectorCellFill = 'tinted' | 'panel';
export type ModelSelectorDensity = 'normal' | 'compact';
export type ModelSelectorLongNames = 'autofit' | 'span' | 'truncate';
export declare const CONTEXT_CARD_STYLES: readonly ContextCardStyle[];
export declare function isContextCardStyle(value: unknown): value is ContextCardStyle;
export declare function normalizeSelectorColumns(value: unknown): ModelSelectorColumns;
export declare function normalizeSelectorGridStyle(value: unknown): ModelSelectorGridStyle;
export declare function normalizeSelectorCellFill(value: unknown): ModelSelectorCellFill;
export declare function normalizeSelectorDensity(value: unknown): ModelSelectorDensity;
export declare function normalizeSelectorLongNames(value: unknown): ModelSelectorLongNames;
export interface ModelDisplaySettings {
    showStatusEmoji: boolean;
    showProviderName?: boolean;
    contextCardStyle?: ContextCardStyle;
    contextCardAnimateOnOpen?: boolean;
    contextCardAnimDurationMs?: number;
    contextCardWidth?: number;
    contextCardScale?: number;
    contextCardShowHistory?: boolean;
    contextCardShowSparkline?: boolean;
    contextCardShowSession?: boolean;
    contextCardShowCost?: boolean;
    contextCardHistoryBars?: number;
    contextCardCollapsed?: boolean;
    contextCardHidden?: boolean;
    modelSelectorColumns?: ModelSelectorColumns;
    modelSelectorGridStyle?: ModelSelectorGridStyle;
    modelSelectorCellFill?: ModelSelectorCellFill;
    modelSelectorDensity?: ModelSelectorDensity;
    modelSelectorLongNames?: ModelSelectorLongNames;
}
export declare function setDataDirectory(dir: string | undefined): void;
export declare function getDisplaySettingsPath(dataDir?: string): string;
export declare function loadDisplaySettings(dataDir?: string): ModelDisplaySettings;
export declare function saveDisplaySettings(settings: ModelDisplaySettings, dataDir?: string): void;
export declare function isStatusEmojiEnabled(dataDir?: string): boolean;
export declare function setStatusEmojiEnabled(enabled: boolean, dataDir?: string): void;
export declare function isProviderNameEnabled(dataDir?: string): boolean;
export declare function setProviderNameEnabled(enabled: boolean, dataDir?: string): void;
export declare function getHealthCachePath(dataDir?: string): string;
export declare function reloadHealthCacheIfChanged(dataDir?: string): Map<string, ModelHealthResult>;
export declare function loadHealthCache(dataDir?: string, replace?: boolean): Map<string, ModelHealthResult>;
export declare function saveHealthCache(dataDir?: string): void;
export declare function getCachedHealth(modelName: string): ModelHealthResult | undefined;
export declare function getCachedHealthMap(dataDir?: string): Map<string, ModelHealthResult>;
export declare function setCachedHealth(modelName: string, result: ModelHealthResult, persist?: boolean, dataDir?: string): void;
export declare function clearHealthCache(persist?: boolean, dataDir?: string): void;
/** Record live chat success: immediately marks the model healthy and tracks as recent (single batched disk write) */
export declare function recordModelSuccess(modelName: string, latencyMs?: number): void;
/** Record live chat failure: immediately marks the model unhealthy/cooldown and tracks as recent (single batched disk write) */
export declare function recordModelFailure(modelName: string, error?: string): void;
/** Strip any status dots/emojis, stars, brackets, and bullets from display name */
export declare function cleanModelDisplayName(name: string): string;
/**
 * Formats a model's display name with star (⭐ for recent) and status circle (🟢 / 🟡 / 🔴) for the IDE dropdown.
 * Uses cached status so this executes in ~0ms with zero network calls.
 * If showStatusEmoji is false, returns the clean model name without emoji dots or stars.
 */
export declare function formatHealthDisplayName(baseName: string, health?: ModelHealthResult | null, isRecent?: boolean, showStatusEmoji?: boolean): string;
/**
 * Pings a single model endpoint with a lightweight HTTP/HTTPS GET, aborting
 * immediately on headers to avoid downloading content or burning usage.
 */
export declare function pingCustomModel(model: CustomModel, dataDir?: string): Promise<ModelHealthResult>;
/**
 * Smart batch health check:
 * - Deduplicates endpoints so multiple models using 1 API key/host only trigger 1 ping.
 * - Paces requests (concurrency limit = 3, 150ms delay) to prevent burst rate limits.
 * - Reuses fresh cache unless force=true.
 */
export declare function checkAllModelsHealth(models: CustomModel[], force?: boolean, dataDir?: string): Promise<Map<string, ModelHealthResult>>;
//# sourceMappingURL=modelHealth.d.ts.map