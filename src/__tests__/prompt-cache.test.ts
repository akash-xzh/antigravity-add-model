import { describe, expect, it } from 'vitest';
import { applyPromptCache, stripPromptCache } from '../proxy/promptCache';
import type { CustomModel } from '../proxy';

const base = {
  name: 'models/a',
  displayName: 'A',
  provider: 'custom',
  apiFormat: 'anthropic',
  apiUrl: 'https://api.anthropic.com',
  apiKey: 'k',
  externalModelName: 'claude-sonnet-4-5',
  enabled: true,
} as CustomModel;

const anthropicPayload = () => ({
  model: 'claude-sonnet-4-5',
  system: 'You are Antigravity.',
  messages: [
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: 'second' },
  ],
  tools: [{ name: 'run_command', input_schema: { type: 'object' } }],
  max_tokens: 8192,
});

describe('applyPromptCache', () => {
  it('adds anthropic cache_control breakpoints on system, last tool and last user turn', () => {
    const result = applyPromptCache(anthropicPayload(), base, 'anthropic');
    expect(result.system).toEqual([{ type: 'text', text: 'You are Antigravity.', cache_control: { type: 'ephemeral' } }]);
    expect((result.tools as { cache_control?: unknown }[])[0].cache_control).toEqual({ type: 'ephemeral' });
    const messages = result.messages as { role: string; content: unknown }[];
    expect(messages[2].content).toEqual([{ type: 'text', text: 'second', cache_control: { type: 'ephemeral' } }]);
    expect(messages[0].content).toBe('first');
  });

  it('leaves non-caching OpenAI-compatible endpoints untouched', () => {
    const payload = { model: 'x', messages: [{ role: 'user', content: 'hi' }], tools: [{ type: 'function' }] };
    expect(applyPromptCache(payload, { ...base, apiUrl: 'https://api.deepseek.com/v1' }, 'openai')).toBe(payload);
  });

  it('adds a stable prompt_cache_key for official OpenAI', () => {
    const payload = { model: 'gpt-5', messages: [{ role: 'system', content: 'rules' }, { role: 'user', content: 'hi' }] };
    const model = { ...base, apiUrl: 'https://api.openai.com/v1', externalModelName: 'gpt-5' };
    const first = applyPromptCache(payload, model, 'openai') as { prompt_cache_key?: string };
    const second = applyPromptCache(payload, model, 'openai') as { prompt_cache_key?: string };
    expect(first.prompt_cache_key).toBeTruthy();
    expect(first.prompt_cache_key).toBe(second.prompt_cache_key);
  });

  it('adds cache_control for OpenRouter system and user messages', () => {
    const payload = {
      model: 'anthropic/claude-sonnet-4.5',
      messages: [
        { role: 'system', content: 'You are helpful.' },
        { role: 'user', content: 'hi' },
      ],
    };
    const model = { ...base, provider: 'openrouter', apiUrl: 'https://openrouter.ai/api/v1' };
    const result = applyPromptCache(payload, model, 'openai') as { messages: { content: unknown }[] };
    expect(result.messages[0].content).toEqual([{ type: 'text', text: 'You are helpful.', cache_control: { type: 'ephemeral' } }]);
    expect(result.messages[1].content).toEqual([{ type: 'text', text: 'hi', cache_control: { type: 'ephemeral' } }]);
  });

  it('stripPromptCache removes every injected caching field', () => {
    const cached = applyPromptCache(anthropicPayload(), base, 'anthropic');
    const plain = stripPromptCache(cached);
    expect(JSON.stringify(plain)).not.toContain('cache_control');
    expect(plain.system).toEqual([{ type: 'text', text: 'You are Antigravity.' }]);
    expect((plain.messages as { content: unknown }[])[2].content).toEqual([{ type: 'text', text: 'second' }]);
  });
});
