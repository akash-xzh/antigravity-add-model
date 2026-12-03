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

const RATES: Array<[RegExp, TokenPriceRate]> = [
  // DeepSeek
  [/deepseek[-_.]?v4(?:\.\d+)?[-_.]?flash/, { input: 0.14, output: 0.28, cacheRead: 0.0028 }],
  [/deepseek[-_.]?v4(?:\.\d+)?[-_.]?pro/, { input: 0.435, output: 0.87, cacheRead: 0.003625 }],
  [/deepseek[-_.]?(?:v3|chat|reasoner|r1)/, { input: 0.14, output: 0.28, cacheRead: 0.0028 }],
  // Claude
  [/claude[-_.]?(?:haiku[-_.]?4[-_.]?5|4[-_.]?5[-_.]?haiku)/, { input: 1.0, output: 5.0, cacheRead: 0.1 }],
  [/claude[-_.]?(?:sonnet[-_.]?5|5[-_.]?\d*[-_.]?sonnet)/, { input: 2.0, output: 10.0, cacheRead: 0.2 }],
  [/claude[-_.]?(?:sonnet[-_.]?4|4[-_.]?\d*[-_.]?sonnet)/, { input: 3.0, output: 15.0, cacheRead: 0.3 }],
  [/claude[-_.]?(?:opus[-_.]?5|5[-_.]?\d*[-_.]?opus|opus[-_.]?4[-_.]?7)/, { input: 5.0, output: 25.0, cacheRead: 0.5 }],
  [/claude[-_.]?(?:opus[-_.]?4|4[-_.]?\d*[-_.]?opus)/, { input: 5.0, output: 25.0, cacheRead: 0.5 }],
  // Gemini
  [/gemini[-_.]?4[-_.]?(?:neon|hydrogen|argon|carbon|pro)/, { input: 1.5, output: 7.5, cacheRead: 0.15 }],
  [/gemini[-_.]?3(?:\.\d+)?[-_.]?flash[-_.]?lite|gemini[-_.]?2\.5[-_.]?flash[-_.]?lite/, { input: 0.3, output: 2.5, cacheRead: 0.03 }],
  [/gemini[-_.]?[234](?:\.\d+)?[-_.]?flash/, { input: 1.5, output: 7.5, cacheRead: 0.15 }],
  [/gemini[-_.]?[23](?:\.\d+)?[-_.]?pro/, { input: 1.25, output: 10.0, cacheRead: 0.125 }],
  // OpenAI / GPT
  [/gpt[-_.]?4o[-_.]?mini/, { input: 0.15, output: 0.6, cacheRead: 0.075 }],
  [/gpt[-_.]?4o/, { input: 2.5, output: 10.0, cacheRead: 1.25 }],
  [/gpt[-_.]?5(?:\.\d+)?[-_.]?luna/, { input: 1.0, output: 6.0, cacheRead: 0.1 }],
  [/gpt[-_.]?5(?:\.\d+)?[-_.]?terra/, { input: 2.5, output: 15.0, cacheRead: 0.25 }],
  [/gpt[-_.]?5(?:\.\d+)?[-_.]?sol/, { input: 5.0, output: 30.0, cacheRead: 0.5 }],
  [/gpt[-_.]?oss[-_.]?120b/, { input: 0.15, output: 0.6, cacheRead: 0.03 }],
  // GLM / Qwen
  [/glm[-_.]?5(?:\.\d+)?[-_.]?flash/, { input: 0.1, output: 0.4, cacheRead: 0.02 }],
  [/glm[-_.]?[45]/, { input: 0.5, output: 2.0, cacheRead: 0.1 }],
  [/qwen[-_.]?3(?:\.\d+)?/, { input: 0.2, output: 0.8, cacheRead: 0.04 }],
];

export function normalizePricingModelName(name: string): string {
  let m = String(name || '').trim();
  if (!m) return '';
  // Strip status emojis & optional provider tag
  m = m.replace(/^[🟢🔴⚪🟡⭐\s•·|-]+(?:\[[^\]]+\]\s*)?[•·|-]?\s*/u, '').trim();
  if (m.includes('/')) m = m.slice(m.lastIndexOf('/') + 1);
  m = m
    .replace(/\s*\([^)]+\)\s*$/i, '')
    .replace(/\s+(?:minimal|low|medium|high|extra\s*high|xhigh|extra|max)\s*$/i, '')
    .replace(/(?:[-:.]free|\s*\(free\))$/i, '')
    .replace(/-\d{3,4}$/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
  return m;
}

export function findTokenPriceRate(modelName: string): { key: string; rate: TokenPriceRate } | undefined {
  const normalized = normalizePricingModelName(modelName);
  if (!normalized) return undefined;
  for (const [pattern, rate] of RATES) {
    if (pattern.test(normalized)) return { key: normalized, rate };
  }
  return undefined;
}

export function estimateSessionTokenCost(params: {
  modelName: string;
  sessionInputTokens?: number;
  sessionCachedTokens?: number;
  sessionOutputTokens?: number;
  lastInputTokens?: number;
  lastCachedTokens?: number;
  lastOutputTokens?: number;
}): TokenCostEstimate | undefined {
  const found = findTokenPriceRate(params.modelName);
  if (!found) return undefined;
  const { key, rate } = found;
  const sIn = Math.max(0, params.sessionInputTokens ?? 0);
  const sCached = Math.max(0, params.sessionCachedTokens ?? 0);
  const sOut = Math.max(0, params.sessionOutputTokens ?? 0);
  if (sIn === 0 && sCached === 0 && sOut === 0) return undefined;

  const sessionCostUsd =
    (sIn * rate.input + sCached * rate.cacheRead + sOut * rate.output) / 1_000_000;
  const cacheSavedUsd = Math.max(0, (sCached * Math.max(0, rate.input - rate.cacheRead)) / 1_000_000);

  let lastTurnCostUsd: number | undefined;
  const lIn = params.lastInputTokens ?? 0;
  const lCached = params.lastCachedTokens ?? 0;
  const lOut = params.lastOutputTokens ?? 0;
  if (lIn > 0 || lCached > 0 || lOut > 0) {
    lastTurnCostUsd = (lIn * rate.input + lCached * rate.cacheRead + lOut * rate.output) / 1_000_000;
  }

  return {
    modelKey: key,
    sessionCostUsd,
    ...(lastTurnCostUsd !== undefined ? { lastTurnCostUsd } : {}),
    cacheSavedUsd,
  };
}
