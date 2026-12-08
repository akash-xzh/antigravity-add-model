/** Read-only context information. Native transcripts omit system prompts and usage metadata. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import {
  appendConversationSpeedSample,
  clearConversationUsage,
  computeCacheRegimeStats,
  getConversationUsage,
  getLastCustomProviderError,
  recordRollingThroughputSample,
  tokensPerSecond,
  type CustomProviderErrorInfo,
} from './proxy/conversationUsage';
import { findNativeLimit } from './proxy/nativeLimits';
import {
  estimateSessionTokenCost,
  type TokenCostEstimate,
} from './proxy/tokenCost';
import {
  getPromptCacheWarmUntil,
  isLocalInferenceRuntime,
  recordPromptCacheTurn,
} from './proxy/promptCacheClock';
import {
  DEFAULT_COMPACTION_THRESHOLD_PERCENT,
  nativeCheckpointConfig,
  type CustomModelConfig,
} from './proxy/modelUtils';

export interface ContextModel {
  name?: string;
  displayName?: string;
  externalModelName?: string;
  provider?: string;
  apiUrl?: string;
  apiFormat?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsVision?: boolean;
  supportsThinking?: boolean;
  compactionReasoningEffort?: string;
  compactionThresholdPercent?: number;
}
export interface ChatContextRequest {
  conversationId?: string;
  title?: string;
  modelName?: string;
  discoverLimit?: boolean;
}
export interface ChatContextUsage {
  conversationId: string;
  source: 'actual' | 'estimated' | 'unavailable';
  /** Real provider prompt tokens (uncached input + cache read) when Antigravity recorded them. */
  actualTokens?: number;
  /** Real tokens spent on what the transcript cannot show: system prompt, tool definitions, images. */
  overheadTokens?: number;
  /** Estimated system prompt token size from the live request payload. */
  systemTokens?: number;
  /** Estimated tool definitions token size from the live request payload. */
  toolTokens?: number;
  /** Visible transcript only: excludes hidden prompts, tool definitions and images. */
  currentTokens?: number;
  visibleInputTokens?: number;
  visibleOutputTokens?: number;
  actualInputTokens?: number;
  actualCachedTokens?: number;
  actualOutputTokens?: number;
  sessionInputTokens?: number;
  sessionCachedTokens?: number;
  sessionOutputTokens?: number;
  turns?: number;
  compactions?: number;
  tokensPerTurn?: number;
  turnsUntilCompaction?: number;
  maxTokens?: number;
  limitSource?: 'configured' | 'native-catalog' | 'public-catalog';
  /** Measured provider generation speed of the last turn (rolling 10-call average when available). */
  tokensPerSecond?: number;
  /** Measured time to first token of the last turn. */
  ttftMs?: number;
  /** Recent per-turn prompt token counts (up to 24) for the floating card history chart. */
  turnHistory?: number[];
  /** Parallel epoch-ms timestamps for turnHistory entries (0 when unavailable). */
  turnHistoryTimes?: number[];
  /** Recent valid tokens/sec samples (up to 10) for the speed sparkline. */
  speedHistory?: number[];
  /** Estimated USD session cost, cache savings, and last turn cost based on model list pricing. */
  tokenCost?: TokenCostEstimate;
  /** Cumulative prompt cache hit percentage for the active model/compaction regime. */
  regimeCacheHitPct?: number;
  /** Most recent custom provider error (never set for official Google models). */
  lastCustomError?: CustomProviderErrorInfo;
  /** Whether the prompt prefix cache is currently within its warm TTL window. */
  cacheState?: 'warm' | 'cold';
  /** Remaining warm TTL window in milliseconds when cacheState === 'warm'. */
  cacheWarmRemainingMs?: number;
  /** Epoch-ms deadline until which the prompt cache stays live (0 = explicitly cold after switch/compaction). */
  promptCacheWarmUntil?: number;
  compactionThresholdPercent?: number;
  compactionAtTokens?: number;
  tokensUntilCompaction?: number;
  /**
   * Which policy the IDE checkpoints with: `custom` and `default` are the proxy's per-model
   * override (the default is 80% of a declared context window), `ide` is the IDE's own new-token
   * default that a window percentage cannot describe.
   */
  compactionSource?: 'custom' | 'default' | 'ide';
}
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
interface TranscriptSnapshot {
  result: ChatContextUsage;
  mtimeMs: number;
  lastCheckpointAt?: number;
  lastUsageAt?: number;
  turnHistory?: number[];
  turnHistoryTimes?: number[];
}
const transcriptCache = new Map<string, { stamp: string; size: number; snapshot: TranscriptSnapshot }>();
const pendingTranscripts = new Map<string, Promise<TranscriptSnapshot>>();
const validLimit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const validPercent = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 10 && value <= 90 ? value : undefined;
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
const entryTimestamp = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
};
const STATUS_PREFIX_RE = /^[🟢🔴⚪🟡⭐\s•·|-]+(?:\[[^\]]+\]\s*)?[•·|-]?\s*/u;
const label = (value?: string) =>
  typeof value === 'string'
    ? value
        .trim()
        .replace(STATUS_PREFIX_RE, '')
        .replace(/[▾▲▼◂▸◀▶]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
    : '';
const modelKey = (value?: string) => label(value).replace(/^models\//, '').replace(/[^a-z0-9]/g, '');
const normalizeEffortKey = (value: string) => value.replace(/extrahigh$/, 'xhigh');
const stripEffortKey = (value: string) => value.replace(/(?:extrahigh|xhigh|minimal|medium|low|high|extra|max)$/, '');

/** Never let an earlier prefix match shadow an exact model or effort variant. */
export function findContextModel(name: string | undefined, models: ContextModel[]): ContextModel | undefined {
  const nameLabel = label(name);
  if (!nameLabel) return undefined;
  for (const field of ['displayName', 'name', 'externalModelName'] as const) {
    const matches = models.filter((model) => label(model[field]) === nameLabel);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return undefined;
  }
  const key = modelKey(name);
  const normalizedKey = normalizeEffortKey(key);
  const withoutProvider =
    typeof name === 'string'
      ? name.replace(
          /\s*\([^)]+\)\s*(?=(?:\(\s*(?:minimal|low|medium|high|extra\s*high|xhigh|extra|max)\s*\)|(?:minimal|low|medium|high|extra\s*high|xhigh|extra|max))?\s*$)/i,
          ' ',
        )
      : '';
  const noProviderKey = normalizeEffortKey(modelKey(withoutProvider));
  const matches = models.filter((model) =>
    [model.displayName, model.name, model.externalModelName].some((value) => {
      if (!value) return false;
      const candidate = modelKey(value);
      const normCandidate = normalizeEffortKey(candidate);
      return (
        candidate === key ||
        normCandidate === normalizedKey ||
        (noProviderKey && normCandidate === noProviderKey)
      );
    }),
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return undefined;
  // When the picker trigger omits/changes the effort suffix (e.g. "GLM 5.3 Flash Extra High" vs
  // saved "GLM 5.3 Flash (XHigh)" or with a provider suffix), fall back to the stripped base key
  // only if all matching models agree on the same contextWindow.
  const baseKeys = new Set([stripEffortKey(normalizedKey), stripEffortKey(noProviderKey)].filter(Boolean));
  baseKeys.delete(normalizedKey);
  if (baseKeys.size > 0) {
    const baseMatches = models.filter((model) =>
      [model.displayName, model.name, model.externalModelName].some((value) => {
        if (!value) return false;
        const candidate = stripEffortKey(normalizeEffortKey(modelKey(value)));
        return baseKeys.has(candidate);
      }),
    );
    if (baseMatches.length === 1) return baseMatches[0];
    if (baseMatches.length > 1) {
      const windows = new Set(baseMatches.map((m) => m.contextWindow).filter(validLimit));
      if (windows.size === 1) return baseMatches.find((m) => validLimit(m.contextWindow));
    }
  }
  return undefined;
}

/** A title is usable only when it identifies one conversation, including archived rows. */
export function findConversationIdByTitle(title: unknown, dataDirectory: string): string | undefined {
  if (typeof title !== 'string' || !title.trim() || title.length > 512) return undefined;
  const filename = path.join(dataDirectory, 'conversation_summaries.db');
  if (!fs.existsSync(filename)) return undefined;
  try {
    // Electron versions without node:sqlite simply leave identity unavailable.
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(filename, { readOnly: true });
    try {
      const rows = db.prepare('SELECT conversation_id FROM conversation_summaries WHERE title = ? LIMIT 2')
        .all(title.trim()) as { conversation_id: string }[];
      return rows.length === 1 && UUID.test(rows[0].conversation_id) ? rows[0].conversation_id : undefined;
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

async function readChatContextSnapshot(
  conversationId: unknown,
  dataDirectory: string,
): Promise<TranscriptSnapshot> {
  const id = typeof conversationId === 'string' && UUID.test(conversationId) ? conversationId : '';
  const unavailable: TranscriptSnapshot = { result: { conversationId: id, source: 'unavailable' }, mtimeMs: 0 };
  if (!id) return unavailable;
  const filename = path.join(dataDirectory, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  try {
    const stat = await fs.promises.stat(filename);
    // Do not show a truncated tail as the whole context. Large/unsupported files are explicitly unavailable.
    if (!stat.isFile() || stat.size > MAX_TRANSCRIPT_BYTES) return unavailable;
    const stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
    const cached = transcriptCache.get(filename);
    if (cached?.stamp === stamp) return { ...cached.snapshot, result: { ...cached.snapshot.result } };
    // If transcript.jsonl shrunk (e.g. Antigravity "Undo to this point"), discard any
    // in-memory pre-undo usage recorded for the reverted turns so the pill drops immediately.
    if (cached && stat.size < cached.size) clearConversationUsage(id);
    const pending = pendingTranscripts.get(filename);
    if (pending) {
      const resolved = await pending;
      return { ...resolved, result: { ...resolved.result } };
    }
    const read = async (): Promise<TranscriptSnapshot> => {
      let characters = 0;
      let inputChars = 0;
      let outputChars = 0;
      let entries = 0;
      let malformed = false;
      let compactions = 0;
      let turns = 0;
      let lastPrompt = 0;
      let lastInput = 0;
      let lastCached = 0;
      let lastOutput = 0;
      let sessionInput = 0;
      let sessionCached = 0;
      let sessionOutput = 0;
      let lastCheckpointAt: number | undefined;
      let lastUsageAt: number | undefined;
      const turnHistory: number[] = [];
      const turnHistoryTimes: number[] = [];
      const MAX_HISTORY_BARS = 24;
      const input = fs.createReadStream(filename, { encoding: 'utf8' });
      const lines = readline.createInterface({ input, crlfDelay: Infinity });
      try {
        for await (const line of lines) {
          if (!line.trim()) continue;
          try {
            const entry = JSON.parse(line);
            if (!entry || typeof entry !== 'object' || typeof entry.type !== 'string' ||
                typeof entry.source !== 'string') {
              malformed = true;
              continue;
            }
            const ts = entryTimestamp(entry.created_at);
            // The native structured CHECKPOINT starts a new visible context while preserving
            // cumulative session burn totals across compactions.
            // Quoted "resuming" text in user messages is never a checkpoint.
            const isSystemCheckpoint = entry.type === 'CHECKPOINT' && entry.source === 'SYSTEM';
            if (isSystemCheckpoint) {
              characters = 0;
              inputChars = 0;
              outputChars = 0;
              compactions += 1;
              turns = 0;
              lastPrompt = 0;
              lastInput = 0;
              lastCached = 0;
              lastOutput = 0;
              lastUsageAt = undefined;
              if (ts !== undefined) lastCheckpointAt = ts;
            }
            let entryChars = 0;
            if (typeof entry.content === 'string') entryChars += entry.content.length;
            if (typeof entry.thinking === 'string') entryChars += entry.thinking.length;
            if (Array.isArray(entry.tool_calls)) entryChars += JSON.stringify(entry.tool_calls).length;
            characters += entryChars;
            if (entry.source === 'MODEL' || entry.type === 'PLANNER_RESPONSE') outputChars += entryChars;
            else inputChars += entryChars;
            // Native per-step usage: immediate input excludes cached prompt tokens, so the real
            // prompt size is both together and includes the hidden system prompt, tools and images.
            const rawInput = count(entry.input_tokens);
            const cached = count(entry.cache_read_tokens);
            const output = count(entry.output_tokens);
            if (rawInput !== undefined || output !== undefined) {
              const turnInput = rawInput ?? 0;
              const turnCached = cached ?? 0;
              const turnOutput = output ?? 0;
              sessionInput += turnInput;
              sessionCached += turnCached;
              sessionOutput += turnOutput;
              // A CHECKPOINT entry's token counts belong to the summarizer call (pre-compaction
              // input + summary output), not the post-compaction active context size.
              if (!isSystemCheckpoint) {
                turns += 1;
                lastInput = turnInput;
                lastCached = turnCached;
                lastOutput = turnOutput;
                lastPrompt = lastInput + lastCached;
                if (lastPrompt > 0) {
                  turnHistory.push(lastPrompt);
                  turnHistoryTimes.push(ts ?? 0);
                  if (turnHistory.length > MAX_HISTORY_BARS) {
                    turnHistory.shift();
                    turnHistoryTimes.shift();
                  }
                }
                if (ts !== undefined) lastUsageAt = ts;
              }
            }
            entries++;
          } catch {
            malformed = true;
          }
        }
      } finally {
        lines.close();
        input.destroy();
      }
      const after = await fs.promises.stat(filename);
      // A concurrent append or partial JSON line must not cache a falsely small count.
      if (malformed || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || !entries) return unavailable;
      const result: ChatContextUsage = {
        conversationId: id,
        source: 'estimated',
        currentTokens: Math.ceil(characters / 4),
        visibleInputTokens: Math.ceil(inputChars / 4),
        visibleOutputTokens: Math.ceil(outputChars / 4),
        compactions,
      };
      if (turns) {
        result.source = 'actual';
        result.actualTokens = lastPrompt;
        result.actualInputTokens = lastInput;
        result.actualCachedTokens = lastCached;
        result.actualOutputTokens = lastOutput;
        result.sessionInputTokens = sessionInput;
        result.sessionCachedTokens = sessionCached;
        result.sessionOutputTokens = sessionOutput;
        result.turns = turns;
        result.overheadTokens = Math.max(0, lastPrompt - result.currentTokens!);
        result.tokensPerTurn = Math.max(1, Math.round((sessionInput + sessionCached) / turns));
      } else if (sessionInput || sessionCached || sessionOutput) {
        result.sessionInputTokens = sessionInput;
        result.sessionCachedTokens = sessionCached;
        result.sessionOutputTokens = sessionOutput;
      }
      const snapshot: TranscriptSnapshot = {
        result,
        mtimeMs: stat.mtimeMs,
        lastCheckpointAt,
        lastUsageAt,
        ...(turnHistory.length ? { turnHistory, turnHistoryTimes } : {}),
      };
      if (transcriptCache.size >= 100) transcriptCache.delete(transcriptCache.keys().next().value!);
      transcriptCache.set(filename, { stamp, size: stat.size, snapshot });
      return { ...snapshot, result: { ...result } };
    };
    const promise = read();
    pendingTranscripts.set(filename, promise);
    try {
      return await promise;
    } finally {
      pendingTranscripts.delete(filename);
    }
  } catch {
    return unavailable;
  }
}

export async function getChatContextUsage(
  conversationId: unknown,
  dataDirectory: string,
): Promise<ChatContextUsage> {
  return (await readChatContextSnapshot(conversationId, dataDirectory)).result;
}

type Catalog = Record<string, { models?: Record<string, { name?: string; limit?: { context?: number } }> }>;
let catalog: Catalog | undefined;
let catalogExpires = 0;
let catalogPending: Promise<Catalog | undefined> | undefined;

async function publicCatalog(): Promise<Catalog | undefined> {
  if (Date.now() < catalogExpires) return catalog;
  if (catalogPending) return catalogPending;
  catalogPending = (async () => {
    catalogExpires = Date.now() + 60_000;
    try {
      // A fixed public catalog URL receives no conversation, model name or credentials.
      const response = await fetch('https://models.dev/api.json', { signal: AbortSignal.timeout(5000) });
      if (!response.ok || !response.body) return undefined;
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > 32 * 1024 * 1024) return undefined;
          chunks.push(chunk.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
      catalog = parsed;
      catalogExpires = Date.now() + 300_000;
      return catalog;
    } catch {
      return undefined;
    }
  })();
  try {
    return await catalogPending;
  } finally {
    catalogPending = undefined;
  }
}

/** Exact catalog identifiers only; conflicting provider limits remain unknown. */
export async function discoverContextLimit(modelName: string, provider?: string): Promise<number | undefined> {
  const key = modelKey(modelName);
  if (!key) return undefined;
  const data = await publicCatalog();
  if (!data) return undefined;
  const preferred = provider && data[provider]?.models ? [[provider, data[provider]]] as const : Object.entries(data);
  const limits = new Set<number>();
  for (const [, entry] of preferred) {
    if (!entry || typeof entry !== 'object' || !entry.models || typeof entry.models !== 'object') continue;
    for (const [id, model] of Object.entries(entry.models)) {
      if (!model || typeof model !== 'object' || !validLimit(model.limit?.context)) continue;
      if (modelKey(id) === key || modelKey(model.name) === key) limits.add(model.limit!.context!);
    }
  }
  return limits.size === 1 ? [...limits][0] : undefined;
}

export async function getContextInformation(
  payload: unknown,
  dataDirectory: string,
  models: ContextModel[],
): Promise<ChatContextUsage> {
  const request: ChatContextRequest = payload && typeof payload === 'object' ? payload : {};
  const id = request.conversationId || findConversationIdByTitle(request.title, dataDirectory);
  const snapshot = await readChatContextSnapshot(id, dataDirectory);
  const result = snapshot.result;
  // The proxy records the provider's real usage and stream timing in-process. Usage covers custom
  // models whose steps the language server has not annotated yet, and is lost when the app restarts.
  // Timing also covers native models, whose tokens the transcript already carries.
  let recorded = getConversationUsage(id);
  // Right after a CHECKPOINT resets post-compaction turns to 0, do not re-inject pre-compaction
  // recorded usage as ghost tokens.
  if (recorded && (result.compactions ?? 0) > 0 && !result.turns && snapshot.lastCheckpointAt !== undefined) {
    // Only a parsed CHECKPOINT timestamp is a reliable boundary. mtimeMs is after
    // the checkpoint and would erase genuine post-compaction usage.
    if (recorded.updatedAt <= snapshot.lastCheckpointAt) recorded = undefined;
  }
  if (recorded) {
    const recordedHasTokens =
      recorded.hasTokens === true || (recorded.hasTokens === undefined && (recorded.inputTokens > 0 || recorded.outputTokens > 0));
    const transcriptUsageAt = snapshot.lastUsageAt ?? snapshot.mtimeMs;
    if (recordedHasTokens) {
      const recordedIsNewer = !result.actualTokens || recorded.updatedAt > transcriptUsageAt;
      if (recordedIsNewer) {
        // diagnostics.ts stores total prompt tokens (already including cached tokens) in inputTokens.
        result.source = 'actual';
        result.actualTokens = recorded.inputTokens;
        result.actualInputTokens = Math.max(0, recorded.inputTokens - recorded.cachedTokens);
        result.actualCachedTokens = recorded.cachedTokens;
        result.actualOutputTokens = recorded.outputTokens;
        result.overheadTokens = Math.max(0, result.actualTokens - (result.currentTokens ?? 0));
      }
      if (recorded.systemTokens) result.systemTokens = recorded.systemTokens;
      if (recorded.toolTokens) result.toolTokens = recorded.toolTokens;
      // Only attribute speed/TTFT when recorded belongs to the active turn (never mix turns).
      if (recordedIsNewer || result.actualOutputTokens === recorded.outputTokens) {
        const rollingSpeed = recordRollingThroughputSample(
          id,
          recorded.outputTokens,
          recorded.decodeMs,
          recorded.updatedAt,
        );
        const speed = rollingSpeed ?? tokensPerSecond(recorded.outputTokens, recorded.decodeMs);
        if (speed !== undefined) result.tokensPerSecond = speed;
        if (recorded.ttftMs !== undefined) result.ttftMs = recorded.ttftMs;
        if (recorded.speedHistory?.length) result.speedHistory = [...recorded.speedHistory];
      }
    } else if (result.actualTokens) {
      // Timing-only native entry: `entry.created_at` is the step start time (always earlier
      // than stream-end `recorded.updatedAt`), while `snapshot.mtimeMs` records when the
      // language server flushed the finished turn. Allow a 2s flush grace so native t/s shows
      // reliably while still rejecting genuinely stale Turn 1 transcripts.
      const transcriptFlushedAt = Math.max(snapshot.lastUsageAt ?? 0, snapshot.mtimeMs);
      const staleForTranscriptTurn =
        transcriptFlushedAt > 0 && recorded.updatedAt > transcriptFlushedAt + 2_000;
      if (!staleForTranscriptTurn) {
        const instantSpeed = tokensPerSecond(result.actualOutputTokens, recorded.decodeMs);
        const rollingSpeed = recordRollingThroughputSample(
          id,
          result.actualOutputTokens,
          recorded.decodeMs,
          recorded.updatedAt,
        );
        const speed = rollingSpeed ?? instantSpeed;
        if (speed !== undefined) {
          result.tokensPerSecond = speed;
          const samples = appendConversationSpeedSample(id, speed, recorded.updatedAt);
          if (samples?.length) result.speedHistory = samples;
        }
        if (recorded.ttftMs !== undefined) result.ttftMs = recorded.ttftMs;
      }
    }
  }
  if (snapshot.turnHistory?.length) {
    const history = [...snapshot.turnHistory];
    const historyTimes = [...(snapshot.turnHistoryTimes ?? snapshot.turnHistory.map(() => 0))];
    if (result.actualTokens && history[history.length - 1] !== result.actualTokens) {
      history.push(result.actualTokens);
      historyTimes.push(recorded?.updatedAt ?? snapshot.lastUsageAt ?? Date.now());
      if (history.length > 24) {
        history.shift();
        historyTimes.shift();
      }
    }
    result.turnHistory = history;
    result.turnHistoryTimes = historyTimes;
  } else if (result.actualTokens) {
    result.turnHistory = [result.actualTokens];
    result.turnHistoryTimes = [recorded?.updatedAt ?? snapshot.lastUsageAt ?? Date.now()];
  }
  const name = typeof request.modelName === 'string' && request.modelName.length <= 512 ? request.modelName : '';
  const configured = findContextModel(name, models);
  if (validLimit(configured?.contextWindow)) {
    result.maxTokens = configured.contextWindow;
    result.limitSource = 'configured';
  } else {
    // Official models are absent from the user's configuration; their limit is the one the
    // language server's own catalog declares. A saved custom model keeps its own endpoint limit.
    const native = !configured && name ? findNativeLimit(name) : undefined;
    if (validLimit(native)) {
      result.maxTokens = native;
      result.limitSource = 'native-catalog';
    } else if (request.discoverLimit === true && name) {
      const limit = await discoverContextLimit(configured?.externalModelName || name, configured?.provider);
      if (limit) {
        result.maxTokens = limit;
        result.limitSource = 'public-catalog';
      }
    }
  }
  if (validLimit(result.maxTokens)) {
    // Mirror the IDE's real trigger instead of guessing a share of the window. The proxy only
    // installs a checkpoint override for a saved model that declares its real context window;
    // every other model (including official ones) keeps the IDE's own new-token default.
    const checkpoint = configured
      ? nativeCheckpointConfig(configured as CustomModelConfig)
      : undefined;
    const configuredPercent = validPercent(configured?.compactionThresholdPercent);
    if (checkpoint?.tokenThreshold !== undefined) {
      // Reflect the effective capped share when maxOutputTokens + reserve cap tokenThreshold below 80%.
      result.compactionThresholdPercent = Math.round((checkpoint.tokenThreshold / result.maxTokens) * 100)
        || (configuredPercent ?? DEFAULT_COMPACTION_THRESHOLD_PERCENT);
      result.compactionSource = configuredPercent === undefined ? 'default' : 'custom';
      result.compactionAtTokens = checkpoint.tokenThreshold;
      const inUse = result.actualTokens ?? result.currentTokens;
      if (typeof inUse === 'number' && Number.isFinite(inUse)) {
        result.tokensUntilCompaction = Math.max(0, checkpoint.tokenThreshold - inUse);
        if (result.tokensPerTurn) {
          result.turnsUntilCompaction = Math.ceil(result.tokensUntilCompaction / result.tokensPerTurn);
        }
      }
    } else {
      result.compactionSource = 'ide';
    }
  }
  const cost = estimateSessionTokenCost({
    modelName: name || configured?.displayName || configured?.externalModelName || '',
    sessionInputTokens: result.sessionInputTokens,
    sessionCachedTokens: result.sessionCachedTokens,
    sessionOutputTokens: result.sessionOutputTokens,
    lastInputTokens: result.actualInputTokens,
    lastCachedTokens: result.actualCachedTokens,
    lastOutputTokens: result.actualOutputTokens,
  });
  if (cost) result.tokenCost = cost;
  const cacheRegime = computeCacheRegimeStats({
    conversationId: id,
    modelName: name || configured?.displayName || configured?.externalModelName || '',
    compactions: result.compactions ?? 0,
    sessionPromptTokens: (result.sessionInputTokens ?? 0) + (result.sessionCachedTokens ?? 0),
    sessionCachedTokens: result.sessionCachedTokens ?? 0,
    lastCachedTokens: result.actualCachedTokens ?? 0,
    lastUsageAt: recorded?.updatedAt ?? snapshot.lastUsageAt,
  });
  if (cacheRegime.regimeCacheHitPct !== undefined) result.regimeCacheHitPct = cacheRegime.regimeCacheHitPct;
  const activeRouteKey = configured
    ? `${configured.provider || ''}|${configured.apiUrl || ''}|${configured.externalModelName || configured.name || ''}`
    : `native|${name}`;
  const isLocalRuntime = configured
    ? isLocalInferenceRuntime({
        apiUrl: configured.apiUrl,
        provider: configured.provider,
        apiFormat: configured.apiFormat,
      })
    : false;
  const hasAnthropicMarkers = Boolean(
    configured &&
      (configured.apiFormat === 'anthropic' ||
        configured.provider === 'openrouter' ||
        (typeof configured.apiUrl === 'string' && configured.apiUrl.toLowerCase().includes('openrouter.ai'))),
  );
  // For native/official models whose cached reads arrive via transcript.jsonl rather than customRequest.ts,
  // fold the latest cached read into the clock so the live/cold deadline stays accurate.
  if (!configured && (result.actualCachedTokens ?? 0) > 0 && (recorded?.updatedAt || snapshot.lastUsageAt)) {
    recordPromptCacheTurn({
      conversationId: id,
      routeKey: activeRouteKey,
      compactions: result.compactions ?? 0,
      hasCacheMarkers: false,
      readTokens: result.actualCachedTokens ?? 0,
      sentAtMs: recorded?.updatedAt ?? snapshot.lastUsageAt,
    });
  }
  const warmUntil = getPromptCacheWarmUntil({
    conversationId: id,
    routeKey: activeRouteKey,
    compactions: result.compactions ?? 0,
    fallbackLastUsageAtMs: recorded?.updatedAt ?? snapshot.lastUsageAt,
    fallbackCachedTokens: result.actualCachedTokens,
    fallbackSpec: hasAnthropicMarkers ? 'anthropic_spec' : 'openai_spec',
    isLocalRuntime,
  });
  if (warmUntil !== undefined) {
    result.promptCacheWarmUntil = warmUntil;
    const nowMs = Date.now();
    if (warmUntil > nowMs) {
      result.cacheState = 'warm';
      result.cacheWarmRemainingMs = warmUntil - nowMs;
    } else {
      result.cacheState = 'cold';
    }
  } else {
    if (cacheRegime.cacheState !== undefined) result.cacheState = cacheRegime.cacheState;
    if (cacheRegime.cacheWarmRemainingMs !== undefined) result.cacheWarmRemainingMs = cacheRegime.cacheWarmRemainingMs;
  }
  const lastCustomErr = typeof getLastCustomProviderError === 'function' ? getLastCustomProviderError(id) : undefined;
  if (lastCustomErr) result.lastCustomError = lastCustomErr;
  return result;
}
