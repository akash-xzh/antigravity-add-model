"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.applyPromptCache = applyPromptCache;
exports.stripPromptCache = stripPromptCache;
const CACHE_CONTROL = { type: 'ephemeral' };
function hostOf(apiUrl) {
    try {
        return new URL(apiUrl).hostname.toLowerCase();
    }
    catch {
        return '';
    }
}
function isOpenRouter(model) {
    const host = hostOf(model.apiUrl);
    return model.provider === 'openrouter' || host === 'openrouter.ai' || host.endsWith('.openrouter.ai');
}
function isOfficialOpenAI(model) {
    return hostOf(model.apiUrl) === 'api.openai.com';
}
function stableHash(value) {
    let hash = 5381;
    for (let i = 0; i < value.length; i++)
        hash = ((hash << 5) + hash + value.charCodeAt(i)) | 0;
    return (hash >>> 0).toString(36);
}
function textOf(content) {
    if (typeof content === 'string')
        return content;
    if (!Array.isArray(content))
        return '';
    return content
        .map((block) => (block && typeof block === 'object' ? String(block.text ?? '') : ''))
        .join('');
}
function markLastBlock(list) {
    const last = list[list.length - 1];
    if (!last || typeof last !== 'object')
        return list;
    return [...list.slice(0, -1), { ...last, cache_control: CACHE_CONTROL }];
}
function markLastUserMessage(messages) {
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (!message || typeof message !== 'object')
            continue;
        const record = message;
        if (record.role !== 'user')
            continue;
        const content = record.content;
        const next = Array.isArray(content) && content.length
            ? markLastBlock(content)
            : typeof content === 'string' && content.trim()
                ? [{ type: 'text', text: content, cache_control: CACHE_CONTROL }]
                : content;
        return [...messages.slice(0, i), { ...record, content: next }, ...messages.slice(i + 1)];
    }
    return messages;
}
/**
 * Anthropic honours cache_control breakpoints on the system prompt, the last tool and the last
 * user turn. Without them every turn is billed as uncached input, which is the largest cost in an
 * agent loop that resends the same system prompt and tool schemas.
 */
function applyAnthropicCache(result) {
    const system = result.system;
    if (typeof system === 'string' && system.trim()) {
        result.system = [{ type: 'text', text: system, cache_control: CACHE_CONTROL }];
    }
    else if (Array.isArray(system) && system.length) {
        result.system = markLastBlock(system);
    }
    if (Array.isArray(result.tools) && result.tools.length)
        result.tools = markLastBlock(result.tools);
    if (Array.isArray(result.messages))
        result.messages = markLastUserMessage(result.messages);
}
function markSystemMessage(messages) {
    for (let i = 0; i < messages.length; i++) {
        const message = messages[i];
        if (!message || typeof message !== 'object')
            continue;
        const record = message;
        if (record.role !== 'system')
            continue;
        const content = record.content;
        const next = Array.isArray(content) && content.length
            ? markLastBlock(content)
            : typeof content === 'string' && content.trim()
                ? [{ type: 'text', text: content, cache_control: CACHE_CONTROL }]
                : content;
        return [...messages.slice(0, i), { ...record, content: next }, ...messages.slice(i + 1)];
    }
    return messages;
}
function applyOpenRouterCache(result) {
    if (Array.isArray(result.tools) && result.tools.length)
        result.tools = markLastBlock(result.tools);
    if (Array.isArray(result.messages)) {
        result.messages = markLastUserMessage(markSystemMessage(result.messages));
    }
}
function applyOpenAICacheKey(result, model) {
    const messages = Array.isArray(result.messages) ? result.messages : [];
    const firstUser = messages.find((message) => message?.role === 'user');
    const signature = `${model.externalModelName || model.name}\n${textOf(firstUser?.content).slice(0, 2000)}`;
    result.prompt_cache_key = stableHash(signature);
}
/**
 * Adds provider-side prompt caching to a translated payload. Only formats and hosts whose API
 * documents these fields are touched, so strict OpenAI-compatible servers never see unknown keys.
 */
function applyPromptCache(payload, model, format) {
    if (format === 'anthropic') {
        const result = { ...payload };
        applyAnthropicCache(result);
        return result;
    }
    if (format !== 'openai')
        return payload;
    if (isOfficialOpenAI(model)) {
        const result = { ...payload };
        applyOpenAICacheKey(result, model);
        return result;
    }
    if (isOpenRouter(model)) {
        const result = { ...payload };
        applyOpenRouterCache(result);
        return result;
    }
    return payload;
}
/** Removes every caching field so a rejecting endpoint can be retried with the plain payload. */
function stripPromptCache(payload) {
    const result = { ...payload };
    delete result.prompt_cache_key;
    if (typeof result.system === 'string')
        return result;
    if (Array.isArray(result.system)) {
        result.system = result.system.map((block) => {
            if (!block || typeof block !== 'object')
                return block;
            const { cache_control: _ignored, ...rest } = block;
            return rest;
        });
    }
    for (const field of ['tools', 'messages']) {
        const list = result[field];
        if (!Array.isArray(list))
            continue;
        result[field] = list.map((entry) => {
            if (!entry || typeof entry !== 'object')
                return entry;
            const record = entry;
            const { cache_control: _top, ...rest } = record;
            if (!Array.isArray(record.content))
                return rest;
            return {
                ...rest,
                content: record.content.map((block) => {
                    if (!block || typeof block !== 'object')
                        return block;
                    const { cache_control: _inner, ...inner } = block;
                    return inner;
                }),
            };
        });
    }
    return result;
}
//# sourceMappingURL=promptCache.js.map