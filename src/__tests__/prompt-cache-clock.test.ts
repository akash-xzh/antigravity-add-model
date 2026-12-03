import { describe, expect, it } from 'vitest';
import {
  TTL_MS,
  clearPromptCacheClock,
  formatCacheTimeLeft,
  getPromptCacheWarmUntil,
  isLocalInferenceRuntime,
  recordPromptCacheTurn,
} from '../proxy/promptCacheClock';

const convA = '33333333-3333-4333-8333-333333333333';
const convB = '44444444-4444-4444-8444-444444444444';
const convC = '55555555-5555-4555-8555-555555555555';

describe('promptCacheClock', () => {
  it('tracks Anthropic spec 5m/1h tiers and restarts deadline on reads', () => {
    clearPromptCacheClock(convA);
    const t0 = 1_700_000_000_000;
    const d1 = recordPromptCacheTurn({
      conversationId: convA,
      routeKey: 'anthropic|https://api.anthropic.com|claude-sonnet-4-6',
      hasCacheMarkers: true,
      writeTokens: 12_000,
      sentAtMs: t0,
    });
    expect(d1).toBe(t0 + TTL_MS['5m']);

    // Read 2 minutes later restarts the 5m tier
    const t1 = t0 + 2 * 60_000;
    const d2 = recordPromptCacheTurn({
      conversationId: convA,
      routeKey: 'anthropic|https://api.anthropic.com|claude-sonnet-4-6',
      hasCacheMarkers: true,
      readTokens: 12_000,
      sentAtMs: t1,
    });
    expect(d2).toBe(t1 + TTL_MS['5m']);

    // Switching model invalidates immediately -> 0 (explicitly cold)
    expect(
      getPromptCacheWarmUntil({
        conversationId: convA,
        routeKey: 'openai|https://api.openai.com|gpt-5.6-terra',
      }),
    ).toBe(0);
  });

  it('tracks OpenAI / automatic-prefix 30m floor, 12h proven writes, and 24h retention', () => {
    clearPromptCacheClock(convB);
    const t0 = 1_700_000_000_000;
    const d1 = recordPromptCacheTurn({
      conversationId: convB,
      routeKey: 'custom|http://127.0.0.1:20128/v1|gpt-6.1-sol',
      apiUrl: 'http://127.0.0.1:20128/v1',
      provider: 'custom',
      apiFormat: 'openai',
      readTokens: 35_936,
      sentAtMs: t0,
    });
    expect(d1).toBe(t0 + TTL_MS['30m']);

    // Proven 12h write extends estimatedUntil to +12h
    const d2 = recordPromptCacheTurn({
      conversationId: convB,
      routeKey: 'custom|http://127.0.0.1:20128/v1|gpt-6.1-sol',
      apiUrl: 'http://127.0.0.1:20128/v1',
      readTokens: 40_000,
      writeTiers: { '12h': 20_000 },
      sentAtMs: t0 + 60_000,
    });
    expect(d2).toBe(t0 + 60_000 + TTL_MS['12h']);

    // Compaction invalidates immediately -> 0 (cold)
    expect(
      getPromptCacheWarmUntil({
        conversationId: convB,
        routeKey: 'custom|http://127.0.0.1:20128/v1|gpt-6.1-sol',
        compactions: 1,
      }),
    ).toBe(0);
  });

  it('exempts true local inference runtimes (Ollama/LM Studio) while tracking local routers (port 20128)', () => {
    expect(isLocalInferenceRuntime({ apiUrl: 'http://127.0.0.1:11434/v1', provider: 'ollama', apiFormat: 'ollama' })).toBe(true);
    expect(isLocalInferenceRuntime({ apiUrl: 'http://localhost:1234/v1', provider: 'custom', apiFormat: 'openai' })).toBe(true);
    expect(isLocalInferenceRuntime({ apiUrl: 'http://127.0.0.1:20128/v1', provider: 'custom', apiFormat: 'openai' })).toBe(false);

    clearPromptCacheClock(convC);
    const localDeadline = recordPromptCacheTurn({
      conversationId: convC,
      routeKey: 'ollama|http://127.0.0.1:11434/v1|qwen3:32b',
      apiUrl: 'http://127.0.0.1:11434/v1',
      provider: 'ollama',
      apiFormat: 'ollama',
      readTokens: 8_000,
      sentAtMs: 1_700_000_000_000,
    });
    expect(localDeadline).toBeUndefined();
    expect(
      getPromptCacheWarmUntil({
        conversationId: convC,
        routeKey: 'ollama|http://127.0.0.1:11434/v1|qwen3:32b',
        isLocalRuntime: true,
      }),
    ).toBeUndefined();
  });

  it('formats remaining cache time cleanly', () => {
    const base = 1_700_000_000_000;
    expect(formatCacheTimeLeft(base + 42_000, base)).toBe('<1m');
    expect(formatCacheTimeLeft(base + 4 * 60_000 + 20_000, base)).toBe('4m');
    expect(formatCacheTimeLeft(base + 65 * 60_000, base)).toBe('1h 5m');
    expect(formatCacheTimeLeft(base + 120 * 60_000, base)).toBe('2h');
  });
});
