import type { CustomModel } from '../proxy';
import type { ApiFormat } from '../providers';
/**
 * Adds provider-side prompt caching to a translated payload. Only formats and hosts whose API
 * documents these fields are touched, so strict OpenAI-compatible servers never see unknown keys.
 */
export declare function applyPromptCache(payload: Record<string, unknown>, model: CustomModel, format: ApiFormat): Record<string, unknown>;
/** Removes every caching field so a rejecting endpoint can be retried with the plain payload. */
export declare function stripPromptCache(payload: Record<string, unknown>): Record<string, unknown>;
//# sourceMappingURL=promptCache.d.ts.map