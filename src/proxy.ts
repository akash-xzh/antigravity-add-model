/**
 * Antigravity Local Proxy Server.
 * Routes requests to Google, OpenAI, Anthropic, Ollama, and custom provider endpoints.
 * Intercepts model lists to inject user-defined custom models.
 */

import * as http from 'http';
import * as https from 'https';
import * as fs from 'fs';
import * as path from 'path';
import * as url from 'url';
import log from 'electron-log';

// ─── Types ────────────────────────────────────────────────────────────────

export interface CustomModel {
  name: string;
  displayName: string;
  description: string;
  provider: string;
  providerName?: string;
  apiKey: string;
  apiUrl: string;
  externalModelName: string;
  allowUnauthorized?: boolean;
  encrypted?: boolean;
  _slug?: string;
  timeout?: number;
  maxRetries?: number;
  enabled?: boolean;
  nativeRoles?: import('./proxy/modelCatalog').NativeModelRole[];
  apiFormat?: import('./providers').ApiFormat;
  fallbackModels?: string[];
  reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  compactionReasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  compactionThresholdPercent?: number;
  thinkingBudget?: number;
  maxOutputTokens?: number;
  contextWindow?: number;
  idleTimeout?: number;
  retryBudgetMs?: number;
  circuitBreaker?: import('./proxy/circuitBreaker').CircuitBreakerOptions;
  customHeaders?: Record<string, string>;
  encryptedHeaders?: boolean;
  extraBody?: Record<string, unknown>;
  /** Extra instructions appended after Antigravity's own system instruction for this model. */
  systemPrompt?: string;
  rawUrl?: boolean;
  gateway?: boolean;
  supportsVision?: boolean;
  supportsThinking?: boolean;
  googleProject?: string;
  googleAccounts?: import('./googleAccounts').GoogleAccount[];
  googlePool?: import('./googleAccounts').GooglePoolOptions;
  encryptedGoogleAccounts?: boolean;
}

interface GeminiRequestBody {
  [key: string]: unknown;
  model?: string;
  modelId?: string;
  model_id?: string;
  sessionId?: string;
  conversationId?: string;
  labels?: Record<string, unknown>;
  request?: GeminiRequestBody;
  systemInstruction?: { parts: { text?: string }[] };
  contents?: {
    parts?: { text?: string; functionCall?: unknown; functionResponse?: unknown; thought?: boolean }[];
    role?: string;
  }[];
  tools?: unknown[];
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
  };
}

// ─── Imports ──────────────────────────────────────────────────────────────

let server: http.Server | null = null;
let proxyPort = 0;
let startingProxy: Promise<number> | null = null;
let stoppingProxy: Promise<void> | null = null;
let serviceDataDirectory: string | undefined;
const DEFAULT_SHUTDOWN_GRACE_MS = 1500;
let shutdownGraceMs = DEFAULT_SHUTDOWN_GRACE_MS;
let cloudCodeRouting: CloudCodeRouting | undefined;
const upstreamRequests = new Set<http.ClientRequest>();

function trackUpstream(request: http.ClientRequest): void {
  upstreamRequests.add(request);
  request.once('close', () => upstreamRequests.delete(request));
  if (stoppingProxy) request.destroy();
}

function stopUpstreams(): void {
  for (const request of upstreamRequests) request.destroy();
}

function safeWriteHead(
  res: http.ServerResponse,
  statusCode: number,
  headers?: http.OutgoingHttpHeaders,
): boolean {
  if (res.headersSent || res.writableEnded || res.destroyed || res.socket?.destroyed) return false;
  res.writeHead(statusCode, headers);
  return true;
}

function uiCorsHeaders(req: http.IncomingMessage): Record<string, string> {
  // Keep CORP: cross-origin so Chromium's ORB/CORP checks allow the redirected
  // no-cors /main.js script load from the HTTPS loopback language-server origin,
  // without granting wildcard CORS read access to external websites.
  const headers: Record<string, string> = {
    'Cross-Origin-Resource-Policy': 'cross-origin',
  };
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!origin) return headers;
  try {
    const parsed = new URL(origin);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      parsed.origin === origin
    ) {
      return { ...headers, 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
    }
  } catch {
    /* Invalid origin header: omit Access-Control-Allow-Origin. */
  }
  return headers;
}

function rejectDuringShutdown(res: http.ServerResponse): boolean {
  if (!stoppingProxy) return false;
  if (safeWriteHead(res, 503, { Connection: 'close', 'Content-Type': 'application/json' })) {
    res.end(JSON.stringify({ error: 'Proxy is shutting down' }));
  }
  return true;
}

export interface ProxyStartOptions {
  /** Fixed loopback port for the IDE service; no automatic port fallback. */
  port?: number;
  dataDirectory?: string;
  /** Addon-owned HTTP management routes. Return true when handled. */
  handleManagement?: (req: http.IncomingMessage, res: http.ServerResponse) => boolean;
  /** IDE service has no owned desktop LS; never reuse desktop routing/origin exceptions. */
  allowLanguageServerRouting?: boolean;
  /** Bound draining of unfinished requests on shutdown (default 1500 ms). */
  shutdownGraceMs?: number;
  /** IDE account bootstrap uses PROD, then the account's declared Cloud Code tier. */
  ideCloudCodeRouting?: boolean;
}

// Shared cross-turn state
import {
  modelToolCallIds,
  modelReasoningContent,
  activeStreamContexts,
  translatedToolCalls,
  stateTimestamps,
  startCleanupInterval,
  stopCleanupInterval,
  recordOfficialQuota,
} from './proxy/shared';

// Model configuration & capability detection
import { detectModelCapabilities, nativeCatalogCapabilities, nativeModelExperiments } from './proxy/modelUtils';
import { CloudCodeRouting } from './proxy/cloudCodeRouting';
import {
  catalogModelSlug,
  catalogDisplayNames,
  localModelSlug,
  mergeCloudCodeCatalog,
  mergeOrchestratorModelRoles,
  type OrchestratorRoleIds,
} from './proxy/modelCatalog';
import { configureNativeLimits, nativeLimitsPath, recordNativeLimits } from './proxy/nativeLimits';
import { recordConversationTiming } from './proxy/conversationUsage';
import { allocateModelIdentities, ModelIdentity } from './modelIdentity';

// Custom request transport and model storage
import {
  runCustomModelRequest,
  getProxyMetrics,
  stopCustomRequests,
  notifyCompactionIfNeeded,
  setCompactionNotifier,
} from './proxy/customRequest';
export { setCompactionNotifier };
import { readModelConfig, writeJsonAtomic } from './modelStore';
import { getRequiredProxyPort, listenProxy } from './proxy/listen';
import { subagentRouting, nativeConversationId, SubagentRoutingError } from './proxy/subagentRouting';
import { resolveConfiguredSubagentModel } from './proxy/subagentModels';
import {
  authenticatedGoogleFileUrl,
  getUiMitmToken,
  guardLoopbackRequest,
  languageServerModelsUrl,
  localFilePath,
} from './proxy/loopbackSecurity';
export { getUiMitmToken };
import { forwardNativeGeneration, NativeSubagentRouting, wasForwardedSuccessfully } from './proxy/nativeSubagentResponse';
import { attemptGooglePoolFailover, resolveGoogleFailoverPool } from './proxy/googlePoolFailover';
function getUiMitm(): typeof import('./proxy/uiMitm') | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('./proxy/uiMitm');
  } catch {
    return null;
  }
}
function getGlobalPrompt() {
  try {
    return require('./proxy/globalPrompt');
  } catch {
    return null;
  }
}

function injectGlobalSystemPrompt(raw: Buffer): Buffer {
  try {
    const mod = getGlobalPrompt();
    return mod?.injectGlobalSystemPrompt ? mod.injectGlobalSystemPrompt(raw) : raw;
  } catch {
    return raw;
  }
}

function getModelHealth() {
  try {
    return require('./proxy/modelHealth');
  } catch {
    return null;
  }
}

function setModelHealthDataDirectory(dir?: string): void {
  try {
    getModelHealth()?.setDataDirectory?.(dir);
  } catch {}
}

function loadHealthCache(dir?: string): void {
  try {
    getModelHealth()?.loadHealthCache?.(dir);
  } catch {}
}

function checkAllModelsHealth(models: CustomModel[]): Promise<unknown> {
  try {
    const p = getModelHealth()?.checkAllModelsHealth?.(models);
    return p ? Promise.resolve(p) : Promise.resolve();
  } catch {
    return Promise.resolve();
  }
}

function getCachedHealthMap() {
  try {
    return getModelHealth()?.getCachedHealthMap?.();
  } catch {
    return undefined;
  }
}

function getRecentModels(): string[] {
  try {
    return getModelHealth()?.getRecentModels?.() || [];
  } catch {
    return [];
  }
}

function isRecentModel(name: string): boolean {
  try {
    return Boolean(getModelHealth()?.isRecentModel?.(name));
  } catch {
    return false;
  }
}

function sortCustomModels<T extends { name: string }>(models: T[]): T[] {
  try {
    const mod = getModelHealth();
    return mod?.sortCustomModels ? mod.sortCustomModels(models) : models;
  } catch {
    return models;
  }
}

function recordRecentModel(name: string): void {
  try {
    getModelHealth()?.recordRecentModel?.(name);
  } catch {}
}

function formatHealthDisplayName(baseName: string, health?: unknown, isRecent?: boolean, showStatusEmoji?: boolean): string {
  try {
    const mod = getModelHealth();
    return mod?.formatHealthDisplayName ? mod.formatHealthDisplayName(baseName, health, isRecent, showStatusEmoji) : baseName;
  } catch {
    return baseName;
  }
}

function getCachedHealth(name: string): unknown {
  try {
    return getModelHealth()?.getCachedHealth?.(name);
  } catch {
    return undefined;
  }
}

let languageServerPortResolver: (() => number | undefined) | undefined;
let languageServerRoutingEnabled = false;

/** Registered by the desktop with its own live language-server port getter. */
export function setLanguageServerPortResolver(resolve: () => number | undefined): void {
  languageServerPortResolver = resolve;
}

function currentLanguageServerPort(): number | undefined {
  if (!languageServerRoutingEnabled) return undefined;
  try {
    return languageServerPortResolver?.();
  } catch {
    return undefined;
  }
}

// Dynamic imports (stays require for Electron-specific modules)
// eslint-disable-next-line @typescript-eslint/no-var-requires
const cryptoStore = require('./cryptoStore');

// ─── Model Helpers ────────────────────────────────────────────────────────

function getCustomModelsPath(): string {
  const geminiDir =
    serviceDataDirectory || path.join(require('electron').app.getPath('home'), '.gemini', 'antigravity');
  return path.join(geminiDir, 'custom_models.json');
}

function modelIdentities(models: CustomModel[], upstream?: unknown): Map<string, ModelIdentity> {
  try {
    // Include disabled entries so toggling an effort variant cannot reassign another model's identity.
    const saved = readModelConfig(getCustomModelsPath()).filter(
      (model) => typeof model.name === 'string' && model.name,
    );
    const configured: Array<typeof saved[number]> = [];
    const seen = new Set<string>();
    for (const model of [...saved, ...models]) {
      if (!seen.has(model.name)) {
        seen.add(model.name);
        configured.push(model as typeof saved[number]);
      }
    }
    return new Map(
      allocateModelIdentities(path.dirname(getCustomModelsPath()), configured, upstream).map((identity) => [
        identity.name,
        identity,
      ]),
    );
  } catch (error) {
    log.error(
      '[Proxy] Native model identities unavailable; custom models remain accessible by their direct aliases:',
      error,
    );
    return new Map(
      models.map((model) => [model.name, { name: model.name, catalogId: catalogModelSlug(model, models) }]),
    );
  }
}

function matchCustomModel(models: CustomModel[], ...selectors: unknown[]): CustomModel | undefined {
  const identities = modelIdentities(models);
  // Named aliases remain available even when the finite native enum pool is exhausted.
  for (const selector of selectors) {
    if (typeof selector !== 'string') continue;
    const exact = models.find((model) => model.name === selector);
    if (exact) return exact;
    const named = models.find(
      (model) =>
        identities.get(model.name)?.catalogId === selector.replace(/^models\//, '') ||
        localModelSlug(model) === selector.replace(/^models\//, ''),
    );
    if (named) return named;
  }
  return models.find((model) => {
    const identity = identities.get(model.name);
    return (
      identity?.placeholderId &&
      selectors.some(
        (selector) =>
          selector === identity.placeholderId ||
          selector === `models/${identity.placeholderId}` ||
          selector === identity.placeholderValue,
      )
    );
  });
}

function customCloudCodeCatalog(upstream: unknown = {}): Record<string, unknown> {
  // Official models carry the only authoritative context limit; capture it for the context pill.
  configureNativeLimits(nativeLimitsPath(path.dirname(getCustomModelsPath())));
  recordNativeLimits(upstream);
  const models = sortCustomModels(loadCustomModels());
  const identities = modelIdentities(models, upstream);
  const labels = catalogDisplayNames(models, upstream, getCachedHealthMap(), getRecentModels());
  return mergeCloudCodeCatalog(
    upstream,
    models
      .filter((model) => identities.get(model.name)?.placeholderId)
      .map((model) => {
        const identity = identities.get(model.name)!;
        const slug = identity.catalogId;
        const cap = detectModelCapabilities(model);
        const nativeCap = nativeCatalogCapabilities(model);
        const modelExperiments = nativeModelExperiments(model);
        const capabilities = getAdvertisedModelCapabilities(model);
        return {
          slug,
          mapEntry: {
            displayName: labels.get(model.name),
            ...capabilities,
            recommended: true,
            maxTokens: nativeCap.maxTokens,
            maxOutputTokens: cap.maxOutputTokens,
            tokenizerType: 'LLAMA_WITH_SPECIAL',
            model: identity.placeholderId,
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
            modelProvider: 'MODEL_PROVIDER_GOOGLE',
            // IDE 2.5.5 otherwise summarizes custom chats with its built-in M50.
            // Use its per-model checkpoint configuration so the selected custom
            // model receives the native summary request and its effort override.
            ...(modelExperiments ? { modelExperiments } : {}),
          },
          listEntry: {
            name: 'models/' + slug,
            version: '1.0',
            displayName: labels.get(model.name),
            description: model.description,
            ...capabilities,
            inputTokenLimit: cap.maxTokens,
            outputTokenLimit: cap.maxOutputTokens,
            supportedGenerationMethods: ['generateContent', 'countTokens'],
          },
        };
      }),
  );
}

function getAdvertisedModelCapabilities(model: CustomModel) {
  const cap = detectModelCapabilities(model);
  const nativeGoogle =
    !model.gateway &&
    (model.apiFormat === 'google' || (!model.apiFormat && ['google', 'google-cloudcode'].includes(model.provider)));
  return {
    supportsImages: cap.supportsImages,
    supportsThinking: cap.isThinking,
    supportsVideo: false,
    supportedMimeTypes: {
      ...(cap.supportsImages
        ? {
            'image/png': true,
            'image/jpeg': true,
            'image/webp': true,
            'image/gif': true,
            ...(nativeGoogle ? { 'image/heic': true, 'image/heif': true } : {}),
          }
        : {}),
      'text/plain': true,
      'text/markdown': true,
      'text/html': true,
      'text/css': true,
      'text/xml': true,
      'text/csv': true,
      'application/json': true,
      'application/pdf': true,
      'application/x-javascript': true,
      'application/x-typescript': true,
      'application/x-python-code': true,
      'application/x-ipynb+json': true,
    },
  };
}

/** Configuration files whose leftover backup has already been looked at in this process. */
const checkedConfigBackups = new Set<string>();

// ─── Model Loading ────────────────────────────────────────────────────────

export function loadCustomModels(): CustomModel[] {
  const filePath = getCustomModelsPath();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { validateCustomModel } = require('./schemaValidator');

  if (!fs.existsSync(filePath)) {
    const defaultModels = {
      models: [
        {
          name: 'models/gpt-4o',
          displayName: 'GPT-4o (OpenAI via Proxy)',
          description: 'OpenAI GPT-4o model redirected through proxy',
          provider: 'openai',
          apiKey: process.env.OPENAI_API_KEY || 'YOUR_OPENAI_API_KEY',
          apiUrl: 'https://api.openai.com/v1/chat/completions',
          externalModelName: 'gpt-4o',
        },
        {
          name: 'models/claude-3-5-sonnet',
          displayName: 'Claude 3.5 Sonnet (Anthropic via Proxy)',
          description: 'Anthropic Claude 3.5 Sonnet model redirected through proxy',
          provider: 'anthropic',
          apiKey: process.env.ANTHROPIC_API_KEY || 'YOUR_ANTHROPIC_API_KEY',
          apiUrl: 'https://api.anthropic.com/v1/messages',
          externalModelName: 'claude-3-5-sonnet-latest',
        },
        {
          name: 'models/llama3',
          displayName: 'Llama 3 (Local Ollama)',
          description: 'Local Ollama Llama 3 model run on your machine',
          provider: 'ollama',
          apiUrl: 'http://localhost:11434/v1/chat/completions',
          externalModelName: 'llama3',
        },
      ],
    };
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      (defaultModels.models as CustomModel[]).forEach((m) => {
        (m as unknown as Record<string, unknown>).encrypted = false;
      });
      const encrypted = cryptoStore.encryptModels(defaultModels.models);
      fs.writeFileSync(filePath, JSON.stringify({ models: encrypted }, null, 2), 'utf-8');
    } catch (e) {
      log.error('[Proxy] Failed to write default custom_models.json', e);
    }
    return cryptoStore.decryptModels(defaultModels.models);
  }

  try {
    const models = readModelConfig(filePath) as CustomModel[];

    // Auto-migration check. The retired base64 form was saved with the encrypted flags set, so it is
    // looked for whatever those flags say.
    const unprotected = (value: unknown) =>
      typeof value === 'string' && value && value !== 'none' && !/^(enc:|fallback:|local-gcm:)/.test(value);
    const retired = (value: unknown) => typeof value === 'string' && value.startsWith('fallback:');
    const accountSecrets = (m: CustomModel) =>
      (m.googleAccounts || []).flatMap((account) => [account.accessToken, account.refreshToken, account.clientSecret]);
    const needsMigration = models.some(
      (m) =>
        (!m.encrypted && unprotected(m.apiKey)) ||
        (!m.encryptedHeaders && Object.values(m.customHeaders || {}).some(unprotected)) ||
        (!m.encryptedGoogleAccounts && accountSecrets(m).some(unprotected)) ||
        [m.apiKey, ...Object.values(m.customHeaders || {}), ...accountSecrets(m)].some(retired),
    );
    if (needsMigration) {
      log.info('[Proxy] Plaintext custom_models.json detected. Migrating to encrypted format...');
      const encryptedModels = cryptoStore.encryptModels(models);
      for (const model of encryptedModels) {
        if (retired(model.apiKey)) model.apiKey = cryptoStore.protectStoredSecret(model.apiKey);
        if (model.customHeaders && (!model.encryptedHeaders || Object.values(model.customHeaders).some(retired))) {
          model.customHeaders = Object.fromEntries(
            Object.entries(model.customHeaders).map(([name, value]) => [
              name,
              unprotected(value) || retired(value) ? cryptoStore.protectStoredSecret(value) : value,
            ]),
          );
          model.encryptedHeaders = true;
        }
        if (model.googleAccounts && (!model.encryptedGoogleAccounts || accountSecrets(model).some(retired))) {
          model.googleAccounts = model.googleAccounts.map((account) => {
            const encrypted = { ...account };
            for (const field of ['accessToken', 'refreshToken', 'clientSecret'])
              if (unprotected(encrypted[field]) || retired(encrypted[field]))
                encrypted[field] = cryptoStore.protectStoredSecret(encrypted[field]);
            return encrypted;
          });
          model.encryptedGoogleAccounts = true;
        }
      }
      try {
        writeJsonAtomic(filePath, { models: encryptedModels });
        log.info('[Proxy] Successfully migrated custom_models.json to encrypted format.');
        // Continue through validation and enabled filtering below.
      } catch (err) {
        log.error('[Proxy] Failed to write encrypted custom_models.json during migration:', err);
      }
    }
    // Earlier releases left an unencrypted copy of this file beside it.
    if (!checkedConfigBackups.has(filePath)) {
      checkedConfigBackups.add(filePath);
      cryptoStore.removePlaintextBackup(filePath);
    }

    const decrypted = cryptoStore.decryptModels(models) as CustomModel[];
    for (const model of decrypted) {
      if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(model.apiKey || '')) {
        model.enabled = false;
        log.warn('[Proxy] Skipping a model whose API key could not be decrypted');
        continue;
      }
      if (model.googleAccounts) {
        model.googleAccounts = model.googleAccounts.flatMap((account) => {
          const decryptedAccount = { ...account };
          for (const field of ['accessToken', 'refreshToken', 'clientSecret'] as const) {
            const value = decryptedAccount[field];
            if (!value) continue;
            if (model.encryptedGoogleAccounts) decryptedAccount[field] = cryptoStore.decryptString(value);
            if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(decryptedAccount[field] || '')) {
              log.warn('[Proxy] Skipping a Google account whose credentials could not be decrypted');
              return [];
            }
          }
          return [decryptedAccount];
        });
        model.encryptedGoogleAccounts = false;
      }
      if (model.encryptedHeaders && model.customHeaders) {
        model.customHeaders = Object.fromEntries(
          Object.entries(model.customHeaders).map(([key, value]) => {
            const decryptedHeader = cryptoStore.decryptString(value);
            if (/^(DECRYPTION_FAILED|enc:|fallback:|local-gcm:)/.test(decryptedHeader || '')) {
              model.enabled = false;
              log.warn('[Proxy] Skipping a model whose custom header could not be decrypted');
            }
            return [key, decryptedHeader];
          }),
        );
        model.encryptedHeaders = false;
      }
    }

    // Validate all models
    const validModels: CustomModel[] = [];
    const seenNames = new Set<string>();
    for (let i = 0; i < decrypted.length; i++) {
      const validation = validateCustomModel(decrypted[i]) as { valid: boolean; error?: string };
      if (validation.valid) {
        if (decrypted[i].enabled !== false && !seenNames.has(decrypted[i].name)) {
          seenNames.add(decrypted[i].name);
          if (!decrypted[i].displayName || !decrypted[i].displayName.trim()) {
            decrypted[i].displayName = decrypted[i].externalModelName || decrypted[i].name.replace(/^models\//, '');
          }
          validModels.push(decrypted[i]);
        }
      } else {
        log.warn(`[Proxy] Skipping invalid model at index ${i}: ${validation.error}`);
      }
    }
    if (validModels.length < decrypted.length) {
      log.info(
        `[Proxy] Loaded ${validModels.length}/${decrypted.length} valid models (${decrypted.length - validModels.length} skipped)`,
      );
    }

    return validModels;
  } catch (e) {
    log.error('[Proxy] Failed to parse custom_models.json', e);
    return [];
  }
}

// ─── Google Proxy ─────────────────────────────────────────────────────────

function forwardingHeaders(source: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  const headers = { ...source };
  const nominated = String(headers.connection || '')
    .split(',')
    .map((name) => name.trim().toLowerCase());
  for (const name of [
    ...nominated,
    'connection',
    'keep-alive',
    'transfer-encoding',
    'te',
    'trailer',
    'upgrade',
    'proxy-authenticate',
    'proxy-authorization',
  ]) {
    delete headers[name];
  }
  return headers;
}

function hasSubagentTool(body: GeminiRequestBody): boolean {
  return (
    body.tools?.some((group) => {
      const declarations = (group as { functionDeclarations?: { name?: string }[] })?.functionDeclarations;
      return Array.isArray(declarations) && declarations.some((tool) => tool?.name === 'invoke_subagent');
    }) ||
    body.contents?.some((content) =>
      content.parts?.some((part) => (part.functionCall as { name?: string })?.name === 'invoke_subagent'),
    ) ||
    false
  );
}

/** Forward the native model catalog and add saved models; any upstream failure lists saved models only. */
function forwardCloudCodeCatalog(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
): void {
  const parsedUrl = new URL(req.url!, targetUrl);
  const fwdHeaders = forwardingHeaders(req.headers);
  fwdHeaders['host'] = parsedUrl.host;
  fwdHeaders['content-length'] = String(body.length);
  delete fwdHeaders['accept-encoding'];

  let responded = false;
  const reply = (catalog: unknown = {}, failure?: string) => {
    if (responded || res.headersSent || res.writableEnded || res.destroyed || res.socket?.destroyed) return;
    responded = true;
    // Log the reason: otherwise a missing native list only shows up as a picker with saved models.
    if (failure) {
      log.warn(
        `[Proxy] Native model catalog unavailable from ${parsedUrl.host} (${failure}); listing saved models only.`,
      );
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(customCloudCodeCatalog(catalog)));
  };
  const googleReq = https.request(
    parsedUrl,
    { method: req.method, headers: fwdHeaders as Record<string, string> },
    (googleRes) => {
      const chunks: Buffer[] = [];
      let length = 0;
      googleRes.on('data', (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        length += bytes.length;
        if (length > 8 * 1024 * 1024) {
          reply({}, 'response larger than 8 MB');
          googleReq.destroy();
          return;
        }
        chunks.push(bytes);
      });
      googleRes.on('error', () => reply({}, 'response error'));
      googleRes.on('aborted', () => reply({}, 'response aborted'));
      googleRes.on('end', () => {
        if (!googleRes.statusCode || googleRes.statusCode < 200 || googleRes.statusCode >= 300) {
          reply({}, `HTTP ${googleRes.statusCode || 'unknown'}`);
          return;
        }
        try {
          reply(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reply({}, 'unreadable response');
        }
      });
    },
  );
  // Install before headers arrive: an upstream that never sends headers still gets a bounded fallback.
  googleReq.setTimeout(30_000, () => {
    reply({}, 'timed out');
    googleReq.destroy();
  });
  googleReq.on('error', (error) => reply({}, error.message));
  trackUpstream(googleReq);

  if (body.length > 0) googleReq.write(body);
  googleReq.end();
}

function optedInOrchestratorRoleIds(): OrchestratorRoleIds {
  const models = loadCustomModels();
  // The language server polls listExperiments; without an opted-in model, skip the identity
  // allocation (a file lock and a write) and forward the response untouched.
  if (!models.some((model) => Array.isArray(model.nativeRoles) && model.nativeRoles.length > 0)) {
    return { orchestrators: [], executors: [] };
  }
  const identities = modelIdentities(models);
  const orchestrators: string[] = [];
  const executors: string[] = [];
  const seenOrchestrators = new Set<string>();
  const seenExecutors = new Set<string>();
  for (const model of models) {
    const roles = model.nativeRoles;
    if (!Array.isArray(roles) || roles.length === 0) continue;
    const identity = identities.get(model.name);
    if (!identity?.placeholderId || !identity.catalogId) continue;
    if (roles.includes('orchestrator') && !seenOrchestrators.has(identity.catalogId)) {
      seenOrchestrators.add(identity.catalogId);
      orchestrators.push(identity.catalogId);
    }
    if (roles.includes('executor') && !seenExecutors.has(identity.catalogId)) {
      seenExecutors.add(identity.catalogId);
      executors.push(identity.catalogId);
    }
  }
  return { orchestrators, executors };
}

/** Forward `/v1internal:listExperiments` and append opted-in catalog IDs to `orchestrator-model-roles` only. */
function forwardCloudCodeExperiments(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  body: Buffer,
  targetUrl: string,
  roleIds: OrchestratorRoleIds,
): void {
  const parsedUrl = new URL(req.url!, targetUrl);
  const fwdHeaders = forwardingHeaders(req.headers);
  fwdHeaders['host'] = parsedUrl.host;
  fwdHeaders['content-length'] = String(body.length);
  delete fwdHeaders['accept-encoding'];

  let responded = false;
  const fail = (status: number, message: string) => {
    if (responded || stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
    responded = true;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message } }));
  };

  const googleReq = https.request(
    parsedUrl,
    { method: req.method, headers: fwdHeaders as Record<string, string> },
    (googleRes) => {
      const chunks: Buffer[] = [];
      let length = 0;
      let overflow = false;
      googleRes.on('data', (chunk: Buffer | string) => {
        if (overflow) return;
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        length += bytes.length;
        if (length > 8 * 1024 * 1024) {
          overflow = true;
          fail(502, 'Upstream experiments response exceeded 8 MB');
          googleReq.destroy();
          return;
        }
        chunks.push(bytes);
      });
      googleRes.on('error', () => fail(502, 'Upstream experiments response error'));
      googleRes.on('aborted', () => fail(502, 'Upstream experiments response aborted'));
      googleRes.on('end', () => {
        if (overflow || responded || stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed) {
          return;
        }
        responded = true;
        const rawBody = Buffer.concat(chunks);
        const resHeaders = forwardingHeaders(googleRes.headers);
        let outBody = rawBody;
        resHeaders['content-length'] = String(rawBody.length);
        const encoding = googleRes.headers['content-encoding'];
        const uncompressed = !encoding || String(encoding).toLowerCase() === 'identity';
        if (googleRes.statusCode && googleRes.statusCode >= 200 && googleRes.statusCode < 300 && uncompressed) {
          try {
            const parsed = JSON.parse(rawBody.toString('utf8'));
            const merged = mergeOrchestratorModelRoles(parsed, roleIds);
            if (merged.changed) {
              outBody = Buffer.from(JSON.stringify(merged.payload), 'utf8');
              delete resHeaders['content-encoding'];
              resHeaders['content-length'] = String(outBody.length);
            }
          } catch {
            /* Malformed or non-JSON upstream responses pass through unchanged. */
          }
        }
        res.writeHead(googleRes.statusCode || 502, resHeaders);
        res.end(outBody);
      });
    },
  );
  googleReq.setTimeout(30_000, () => {
    fail(502, 'Upstream experiments request timed out');
    googleReq.destroy();
  });
  googleReq.on('error', (error) => fail(502, error.message));
  trackUpstream(googleReq);

  if (body.length > 0) googleReq.write(body);
  googleReq.end();
}

function proxyToGoogle(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqBody: Buffer,
  nativeSubagent?: NativeSubagentRouting,
): void {
  const generation = req.url!.includes('generateContent') || req.url!.includes('streamGenerateContent');
  // A global prompt applies to native models as well; generation bodies are Gemini JSON.
  if (generation) reqBody = injectGlobalSystemPrompt(reqBody);
  const cloudCode = req.url!.includes('v1internal') || req.url!.includes('daily-cloudcode');
  if (!cloudCodeRouting || !cloudCode || !generation) {
    forwardToGoogle(req, res, reqBody, nativeSubagent);
    return;
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once('close', cancel);
  void cloudCodeRouting
    .resolveForGeneration(req.headers, reqBody, controller.signal)
    .then((origin) => {
      if (!res.destroyed && !res.writableEnded) forwardToGoogle(req, res, reqBody, nativeSubagent, origin);
    })
    .catch(() => {
      if (res.destroyed || res.writableEnded) return;
      log.warn('[Proxy] Could not determine the native Cloud Code account route.');
      if (safeWriteHead(res, 502, { 'Content-Type': 'application/json' })) {
        res.end(
          JSON.stringify({
            error: { message: 'Could not determine the native Cloud Code account route. Please retry.' },
          }),
        );
      }
    })
    .finally(() => res.off('close', cancel));
}

/**
 * Official-model speed telemetry. Antigravity annotates those tokens in the transcript, so only the
 * measured decode window is kept: first byte to last byte of the streamed response.
 */
function tapNativeStream(upstream: http.IncomingMessage, reqBody: Buffer, requestStartedAt: number): void {
  const conversationId = nativeConversationId(reqBody);
  if (!conversationId) return;
  let firstAt = 0;
  let lastAt = 0;
  upstream.on('data', () => {
    const now = Date.now();
    if (!firstAt) firstAt = now;
    lastAt = now;
  });
  upstream.on('end', () =>
    recordConversationTiming(conversationId, {
      ttftMs: firstAt ? firstAt - requestStartedAt : undefined,
      decodeMs: firstAt && lastAt > firstAt ? lastAt - firstAt : undefined,
    }),
  );
}

/**
 * Taps downstream writes for `forwardNativeGeneration` without switching the upstream
 * IncomingMessage into flowing mode (preserving `for await` / `pipeline` backpressure).
 */
function tapNativeResponse(
  res: http.ServerResponse,
  reqBody: Buffer,
  requestStartedAt: number,
): { finish: () => void; cancel: () => void } {
  const conversationId = nativeConversationId(reqBody);
  if (!conversationId) return { finish: () => {}, cancel: () => {} };
  let firstAt = 0;
  let lastAt = 0;
  let settled = false;
  const origWrite = res.write.bind(res) as typeof res.write;
  const origEnd = res.end.bind(res) as typeof res.end;
  res.write = ((chunk: unknown, ...args: unknown[]) => {
    const now = Date.now();
    if (!firstAt) firstAt = now;
    lastAt = now;
    return (origWrite as (...a: unknown[]) => boolean)(chunk, ...args);
  }) as typeof res.write;
  res.end = ((chunk?: unknown, ...args: unknown[]) => {
    if (chunk && typeof chunk !== 'function') {
      const now = Date.now();
      if (!firstAt) firstAt = now;
      lastAt = now;
    }
    return (origEnd as (...a: unknown[]) => http.ServerResponse)(chunk, ...args);
  }) as typeof res.end;
  const restore = () => {
    res.write = origWrite;
    res.end = origEnd;
  };
  return {
    finish() {
      if (settled) return;
      settled = true;
      restore();
      recordConversationTiming(conversationId, {
        ttftMs: firstAt ? firstAt - requestStartedAt : undefined,
        decodeMs: firstAt && lastAt > firstAt ? lastAt - firstAt : undefined,
      });
    },
    cancel() {
      if (settled) return;
      settled = true;
      restore();
    },
  };
}

function forwardToGoogle(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqBody: Buffer,
  nativeSubagent?: NativeSubagentRouting,
  cloudCodeOrigin?: string,
): void {
  const isCloudCodeUrl = req.url!.includes('v1internal') || req.url!.includes('daily-cloudcode');
  const targetUrl = isCloudCodeUrl
    ? cloudCodeOrigin || cloudCodeRouting?.resolve(req.headers) || 'https://daily-cloudcode-pa.googleapis.com'
    : 'https://generativelanguage.googleapis.com';
  const parsedUrl = new URL(req.url!, targetUrl);

  const headers = forwardingHeaders(req.headers);
  headers['host'] = parsedUrl.host;
  // Incoming request bodies have already been buffered and decoded by Node.
  // Never replay their chunked wire framing together with a content length.
  headers['content-length'] = String(reqBody.length);

  const isGeneration = req.url!.includes('generateContent') || req.url!.includes('streamGenerateContent');
  const streamingGeneration = isGeneration && (req.url!.includes('streamGenerateContent') || req.url!.includes('alt=sse'));
  const shouldBufferAndModify = isCloudCodeUrl && !isGeneration;
  const failoverEnabled = isCloudCodeUrl && isGeneration && !!resolveGoogleFailoverPool(loadCustomModels(), reqBody);

  if (shouldBufferAndModify) {
    delete headers['accept-encoding'];
  }
  if (nativeSubagent) headers['accept-encoding'] = 'identity';
  if (failoverEnabled) headers['accept-encoding'] = 'identity';

  const options: https.RequestOptions = {
    method: req.method,
    headers: headers as Record<string, string>,
  };

  let nativeResponse: http.IncomingMessage | undefined;
  const failForwarding = (status: number, message: string) => {
    if (stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (safeWriteHead(res, status, { 'Content-Type': 'application/json' })) {
      res.end(JSON.stringify({ error: { message } }));
    }
  };
  const requestStartedAt = Date.now();
  const proxyReq = https.request(parsedUrl, options, (proxyRes) => {
    if (
      failoverEnabled &&
      (proxyRes.statusCode === 429 || proxyRes.statusCode === 403 || proxyRes.statusCode === 400)
    ) {
      const chunks: Buffer[] = [];
      let bytes = 0;
      let interrupted = false;
      const failErrorBody = () => {
        if (interrupted) return;
        interrupted = true;
        failForwarding(502, 'Google quota response was interrupted.');
        proxyRes.destroy();
      };
      proxyRes.once('error', failErrorBody);
      proxyRes.once('aborted', failErrorBody);
      proxyRes.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 64 * 1024) failErrorBody();
        else chunks.push(chunk);
      });
      proxyRes.once('end', () => {
        if (interrupted) return;
        const original = Buffer.concat(chunks);
        void attemptGooglePoolFailover(
          req,
          res,
          reqBody,
          proxyRes,
          original.toString('utf8'),
          {
            loadCustomModels,
            forwardingHeaders,
            trackUpstream,
            isStopping: () => !!stoppingProxy,
            log,
          },
          nativeSubagent,
          cloudCodeOrigin || targetUrl,
        )
          .then((handled) => {
            // The error-body listeners belong to the short probe read; once the
            // failover decision is made, later error/aborted events are stale.
            interrupted = true;
            if (handled || stoppingProxy) return;
            const responseHeaders = forwardingHeaders(proxyRes.headers);
            responseHeaders['content-length'] = String(original.length);
            if (safeWriteHead(res, proxyRes.statusCode || 429, responseHeaders)) {
              res.end(original);
            }
          })
          .catch(() => failForwarding(502, 'Google account failover failed.'));
      });
      return;
    }
    if (nativeSubagent && isGeneration) {
      nativeResponse = proxyRes;
      const streamHint = req.url!.includes('streamGenerateContent') || req.url!.includes('alt=sse');
      const tap =
        streamingGeneration && (proxyRes.statusCode || 200) < 300
          ? tapNativeResponse(res, reqBody, requestStartedAt)
          : undefined;
      void forwardNativeGeneration(proxyRes, res, nativeSubagent, streamHint).then(
        (result) => {
          if (wasForwardedSuccessfully(result)) tap?.finish();
          else tap?.cancel();
        },
        (error: unknown) => {
          tap?.cancel();
          log.error('[Proxy] Native generation forwarding failed:', error);
          failForwarding(502, 'Native generation forwarding failed.');
        },
      );
      return;
    }

    if (shouldBufferAndModify) {
      const responseChunks: Buffer[] = [];
      let bufferFailed = false;
      const onBufferError = (err?: unknown) => {
        if (bufferFailed) return;
        bufferFailed = true;
        if (err) log.error('[Proxy] Google buffered response error:', err);
        failForwarding(502, 'Google response was interrupted.');
        proxyRes.destroy();
      };
      proxyRes.once('error', onBufferError);
      proxyRes.once('aborted', () => onBufferError());
      proxyRes.on('data', (chunk) => responseChunks.push(chunk));
      proxyRes.on('end', () => {
        if (bufferFailed || stoppingProxy) return;
        const fullResBody = Buffer.concat(responseChunks);
        let text: string;
        const encoding = proxyRes.headers['content-encoding'];
        if (encoding === 'gzip') {
          try {
            const zlib = require('zlib');
            text = zlib.gunzipSync(fullResBody).toString('utf-8');
          } catch (e) {
            log.error('[Proxy] gunzipSync failed:', e);
            text = fullResBody.toString('utf-8');
          }
        } else {
          text = fullResBody.toString('utf-8');
        }

        log.info(
          `[Proxy] Response for ${req.url} (status: ${proxyRes.statusCode}, encoding: ${encoding}, length: ${text.length})`,
        );
        // P0-3: Response body content is NOT logged to disk. Only metadata.

        if (cloudCodeRouting && parsedUrl.pathname === '/v1internal:loadCodeAssist') {
          try {
            cloudCodeRouting.observe(req.headers, proxyRes.statusCode || 500, JSON.parse(text));
          } catch {
            /* Invalid responses must not change the account's upstream routing. */
          }
        }

        if (parsedUrl.pathname === '/v1internal:retrieveUserQuotaSummary' && proxyRes.statusCode === 200) {
          try {
            const authorization = req.headers.authorization;
            const token = typeof authorization === 'string' ? authorization.replace(/^Bearer\s+/i, '').trim() : '';
            const request = JSON.parse(reqBody.toString('utf8')) as Record<string, unknown>;
            const project = typeof request.project === 'string' ? request.project : undefined;
            if (token) {
              for (const model of loadCustomModels()) {
                if (model.provider !== 'google-cloudcode') continue;
                for (const account of model.googleAccounts || []) {
                  if (account.accessToken?.trim() !== token) continue;
                  recordOfficialQuota(JSON.parse(text), {
                    accountId: account.id,
                    clientId: account.clientId,
                    project,
                    endpoint: parsedUrl.origin,
                  });
                }
              }
            }
          } catch {
            /* Unattributed or malformed quota responses must not change saved account measurements. */
          }
        }

        const proxyHost = req.headers.host || 'localhost';
        text = text.replace(/https:(\/\/)daily-cloudcode-pa\.googleapis\.com/g, `http:$1${proxyHost}`);
        text = text.replace(/https:(\/\/)cloudcode-pa\.googleapis\.com/g, `http:$1${proxyHost}`);
        text = text.replace(/https:(\/\/)generativelanguage\.googleapis\.com/g, `http:$1${proxyHost}`);

        const modifiedHeaders = forwardingHeaders(proxyRes.headers);
        delete modifiedHeaders['content-encoding'];

        const modifiedBuffer = Buffer.from(text, 'utf-8');
        modifiedHeaders['content-length'] = String(modifiedBuffer.length);

        if (safeWriteHead(res, proxyRes.statusCode || 200, modifiedHeaders as Record<string, string>)) {
          res.end(modifiedBuffer);
        }
      });
    } else {
      proxyRes.once('error', (err) => {
        log.error('[Proxy] Google response stream error:', err);
        failForwarding(502, 'Google response stream failed.');
        proxyRes.destroy();
      });
      proxyRes.once('aborted', () => {
        if (!res.writableEnded && !res.destroyed) res.destroy();
      });
      if (safeWriteHead(res, proxyRes.statusCode || 200, forwardingHeaders(proxyRes.headers))) {
        if (streamingGeneration && (proxyRes.statusCode || 200) < 300) tapNativeStream(proxyRes, reqBody, requestStartedAt);
        proxyRes.pipe(res);
      } else {
        proxyRes.destroy();
      }
    }
  });

  proxyReq.on('error', (err) => {
    log.error('[Proxy] Google Forwarding Error:', err);
    if (nativeResponse) {
      nativeResponse.destroy(err);
      return;
    }
    failForwarding(502, 'Proxy forwarding failed: ' + err.message);
  });
  proxyReq.setTimeout(60_000, () => {
    log.error('[Proxy] Google proxy request timed out after 60s');
    if (nativeResponse) nativeResponse.destroy(new Error('Google API request timed out'));
    else failForwarding(504, 'Google API request timed out');
    proxyReq.destroy();
  });
  res.once('close', () => {
    if (!res.writableFinished) proxyReq.destroy();
  });
  trackUpstream(proxyReq);

  if (reqBody) {
    proxyReq.write(reqBody);
  }
  proxyReq.end();
}

// ─── File Data Resolver ────────────────────────────────────────────────────

const MAX_RESOLVED_FILE_BYTES = 10 * 1024 * 1024;

async function resolveFileData(
  body: GeminiRequestBody,
  reqHeaders: Record<string, string | string[] | undefined>,
  downstream: http.ServerResponse,
): Promise<void> {
  const contents = body.contents;
  if (!contents) return;
  const authHeader = (reqHeaders['authorization'] || reqHeaders['Authorization'] || '') as string;
  for (const item of contents) {
    if (!item.parts) continue;
    for (let i = 0; i < item.parts.length; i++) {
      if (stoppingProxy || downstream.destroyed || downstream.writableEnded) return;
      const p = item.parts[i] as Record<string, unknown>;
      const fd = p.fileData as { mimeType?: string; fileUri?: string } | undefined;
      if (!fd?.fileUri) continue;
      // Keep image bytes/URLs intact for the wire-format translator. In particular,
      // never decode a binary image as UTF-8 or send incoming Google credentials
      // to an arbitrary image URL. Remote images must be accessible to the provider.
      if (
        (typeof fd.mimeType === 'string' && /^image\//i.test(fd.mimeType.trim())) ||
        /^data:image\//i.test(fd.fileUri)
      )
        continue;
      try {
        const uri = fd.fileUri;
        let fileContent = '';
        if (uri.startsWith('file://')) {
          // Same rule as the translators: local paths only, never a network share.
          const fp = localFilePath(new URL(uri));
          if (fs.existsSync(fp)) {
            const stat = fs.statSync(fp);
            if (stat.isFile() && stat.size <= MAX_RESOLVED_FILE_BYTES) {
              fileContent = fs.readFileSync(fp, 'utf-8');
            } else if (stat.isFile()) {
              log.warn(`[Proxy] Skipping fileData exceeding ${MAX_RESOLVED_FILE_BYTES} bytes`);
            }
          }
        } else if (authHeader && authenticatedGoogleFileUrl(uri)) {
          fileContent = await downloadFileContent(uri, authHeader, downstream);
        }
        if (fileContent) {
          (item.parts[i] as Record<string, unknown>) = { text: '[File content]:\n\n' + fileContent };
        }
      } catch (e) {
        log.warn('[Proxy] File resolve failed:', (e as Error).message);
      }
    }
  }
}

function downloadFileContent(
  fileUrl: string,
  authHeader: string,
  downstream?: http.ServerResponse,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const u = authenticatedGoogleFileUrl(fileUrl);
    if (!u) {
      reject(new Error('Authenticated file downloads require a Google API HTTPS URL'));
      return;
    }
    let settled = false;
    let request: http.ClientRequest | undefined;
    const onDownstreamClose = () => {
      if (downstream && !downstream.writableFinished) {
        request?.destroy(new Error('Client disconnected during file download'));
      }
    };
    const finish = (error?: Error, value?: string) => {
      if (settled) return;
      settled = true;
      downstream?.off('close', onDownstreamClose);
      if (error) reject(error);
      else resolve(value ?? '');
    };
    if (downstream) {
      if (downstream.destroyed || downstream.writableEnded) {
        finish(new Error('Client disconnected before file download'));
        return;
      }
      downstream.once('close', onDownstreamClose);
    }
    request = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: 'GET',
        headers: { Authorization: authHeader },
        timeout: 30000,
      },
      (res) => {
        res.once('error', (err) => finish(err instanceof Error ? err : new Error('File download failed')));
        res.once('aborted', () => finish(new Error('File download aborted')));
        if (res.statusCode !== 200) {
          res.resume();
          finish(new Error('HTTP ' + res.statusCode));
          return;
        }
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        res.on('data', (chunk: Buffer | string) => {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += bytes.length;
          if (totalBytes > MAX_RESOLVED_FILE_BYTES) {
            res.destroy();
            request?.destroy();
            finish(new Error(`File download exceeds ${MAX_RESOLVED_FILE_BYTES} byte limit`));
            return;
          }
          chunks.push(bytes);
        });
        res.once('end', () => finish(undefined, Buffer.concat(chunks).toString('utf8')));
      },
    );
    request.once('error', (err) => finish(err instanceof Error ? err : new Error('File download failed')));
    request.once('timeout', () => request?.destroy(new Error('File download timed out')));
    trackUpstream(request);
    request.end();
  });
}

// ─── Custom Model Request Handler ─────────────────────────────────────────

function handleCustomModelRequest(
  res: http.ServerResponse,
  model: CustomModel,
  body: GeminiRequestBody,
  isStream: boolean,
  cloudEnvelope = true,
  prepared?: ReturnType<typeof subagentRouting.prepareRequest>,
): void {
  if (res.destroyed || res.writableEnded || rejectDuringShutdown(res)) return;
  recordRecentModel(model.name);
  void runCustomModelRequest(
    res,
    model,
    body as import('./proxy/requestOptions').GeminiBody,
    isStream,
    loadCustomModels(),
    cloudEnvelope,
    'request',
    prepared,
  );
}

// ─── Protobuf Utilities ────────────────────────────────────────────────────

interface ProtoField {
  tag: number; // full tag (field_number << 3 | wire_type)
  wireType: number;
  fieldNum: number;
  value: number | Buffer | ProtoField[];
  start: number;
  end: number;
}

function readVarint(buf: Buffer, offset: number): { value: number; bytes: number } {
  let result = 0;
  let shift = 0;
  let bytes = 0;
  while (offset + bytes < buf.length) {
    const byte = buf[offset + bytes];
    result |= (byte & 0x7f) << shift;
    bytes++;
    if (!(byte & 0x80)) break;
    shift += 7;
  }
  return { value: result >>> 0, bytes };
}

function encodeVarint(value: number): Buffer {
  const parts: number[] = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    parts.push(b);
  } while (v !== 0);
  return Buffer.from(parts);
}

function parseProto(buf: Buffer, offset: number, end: number): ProtoField[] {
  const fields: ProtoField[] = [];
  let pos = offset;
  while (pos < end) {
    const start = pos;
    const tagVarint = readVarint(buf, pos);
    const tag = tagVarint.value;
    const wireType = tag & 0x07;
    const fieldNum = tag >>> 3;
    pos += tagVarint.bytes;

    if (wireType === 0) {
      const v = readVarint(buf, pos);
      fields.push({ tag, wireType, fieldNum, value: v.value, start, end: pos + v.bytes });
      pos += v.bytes;
    } else if (wireType === 2) {
      const lenVarint = readVarint(buf, pos);
      pos += lenVarint.bytes;
      const len = lenVarint.value;
      const children = parseProto(buf, pos, pos + len);
      const hasChildren = children.length > 0;
      fields.push({
        tag,
        wireType,
        fieldNum,
        value: hasChildren ? children : buf.subarray(pos, pos + len),
        start,
        end: pos + len,
      });
      pos += len;
    } else if (wireType === 1) {
      fields.push({ tag, wireType, fieldNum, value: buf.subarray(pos, pos + 8), start, end: pos + 8 });
      pos += 8;
    } else if (wireType === 5) {
      fields.push({ tag, wireType, fieldNum, value: buf.subarray(pos, pos + 4), start, end: pos + 4 });
      pos += 4;
    } else {
      break;
    }
  }
  return fields;
}

function encodeProtoBuf(fields: { tag: number; value: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  for (const field of fields) {
    const tagBuf = encodeVarint(field.tag);
    const data = field.value;
    const lenBuf = encodeVarint(data.length);
    parts.push(tagBuf, lenBuf, data);
  }
  return Buffer.concat(parts);
}

function findModelEntryFieldTag(fields: ProtoField[]): number | null {
  const tagCounts = new Map<number, number>();
  for (const f of fields) {
    if (f.wireType === 2) {
      tagCounts.set(f.tag, (tagCounts.get(f.tag) || 0) + 1);
    }
  }
  let bestTag: number | null = null;
  let bestCount = 0;
  for (const [tag, count] of tagCounts) {
    if (count > bestCount) {
      bestCount = count;
      bestTag = tag;
    }
  }
  if (bestTag !== null && bestCount >= 2) {
    // Verify it has nested messages
    const sample = fields.find((f) => f.tag === bestTag && Array.isArray(f.value));
    if (sample) return bestTag;
  }
  return bestTag;
}

function extractFieldMapping(entry: ProtoField[]): Map<number, 'string' | 'varint' | 'bytes'> {
  const mapping = new Map<number, 'string' | 'varint' | 'bytes'>();
  for (const f of entry) {
    if (f.wireType === 2 && Buffer.isBuffer(f.value)) {
      mapping.set(f.fieldNum, 'string');
    } else if (f.wireType === 0) {
      mapping.set(f.fieldNum, 'varint');
    } else if (f.wireType === 2 && Array.isArray(f.value)) {
      mapping.set(f.fieldNum, 'bytes');
    }
  }
  return mapping;
}

function encodeModelEntryForGetModels(
  name: string,
  displayName: string,
  mapping: Map<number, 'string' | 'varint' | 'bytes'>,
): Buffer {
  const fields: { tag: number; value: Buffer }[] = [];
  for (const [fieldNum, protoType] of mapping) {
    if (protoType === 'string') {
      const tag = (fieldNum << 3) | 2;
      if (fieldNum === 1) {
        fields.push({ tag, value: Buffer.from(name, 'utf-8') });
      } else if (fieldNum === 2) {
        fields.push({ tag, value: Buffer.from(displayName, 'utf-8') });
      } else {
        fields.push({ tag, value: Buffer.alloc(0) });
      }
    } else if (protoType === 'varint') {
      const tag = (fieldNum << 3) | 0;
      fields.push({ tag, value: encodeVarint(0) });
    } else {
      const tag = (fieldNum << 3) | 2;
      fields.push({ tag, value: Buffer.alloc(0) });
    }
  }
  return encodeProtoBuf(fields);
}

// ─── GetAvailableModels Proxy Handler ───────────────────────────────────────

function handleGetAvailableModelsProxy(res: http.ServerResponse, reqBody: Buffer, lsUrl: string): void {
  const lsParsed = languageServerModelsUrl(lsUrl, currentLanguageServerPort());
  if (!lsParsed) {
    if (safeWriteHead(res, 400, { 'Content-Type': 'application/json' })) {
      res.end(
        JSON.stringify({ error: { message: 'URL must target the active local language server model-list endpoint' } }),
      );
    }
    return;
  }
  const client = lsParsed.protocol === 'https:' ? https : http;

  const options: https.RequestOptions = {
    method: 'POST',
    hostname: lsParsed.hostname,
    port: lsParsed.port || (lsParsed.protocol === 'https:' ? '443' : '80'),
    path: lsParsed.pathname + lsParsed.search,
    headers: {
      'Content-Type': 'application/grpc-web+proto',
      Accept: 'application/grpc-web+proto',
      'Content-Length': String(reqBody.length),
    },
    // The app's own loopback language server uses a self-signed certificate.
    // This exception is reachable only after matching its trusted port and RPC path.
    rejectUnauthorized: false,
  };

  const lsReq = client.request(options, (lsRes) => {
    const chunks: Buffer[] = [];
    lsRes.on('data', (chunk: Buffer) => chunks.push(chunk));
    lsRes.on('end', () => {
      const responseBuf = Buffer.concat(chunks);
      const customModels = sortCustomModels(loadCustomModels());
      const identities = modelIdentities(customModels);
      let modifiedBuf = responseBuf;

      if (customModels.length > 0 && responseBuf.length > 6) {
        try {
          const flags = responseBuf[0];
          const msgLen = responseBuf.readUInt32BE(1);
          if (5 + msgLen <= responseBuf.length) {
            const msgBody = responseBuf.subarray(5, 5 + msgLen);
            const parsed = parseProto(msgBody, 0, msgBody.length);
            const modelTag = findModelEntryFieldTag(parsed);

            if (modelTag !== null) {
              const sampleEntry = parsed.find((f) => f.tag === modelTag && Array.isArray(f.value));
              if (sampleEntry && Array.isArray(sampleEntry.value)) {
                const fieldMapping = extractFieldMapping(sampleEntry.value);
                const newParts: Buffer[] = [msgBody];

                const labels = catalogDisplayNames(customModels, {}, getCachedHealthMap(), getRecentModels());
                for (const m of customModels) {
                  const placeholderId = identities.get(m.name)?.placeholderId;
                  if (!placeholderId) continue;
                  const displayName = labels.get(m.name) || formatHealthDisplayName(m.displayName, getCachedHealth(m.name), isRecentModel(m.name));
                  const entry = encodeModelEntryForGetModels('models/' + placeholderId, displayName, fieldMapping);
                  const tagBuf = encodeVarint(modelTag);
                  const lenBuf = encodeVarint(entry.length);
                  newParts.push(tagBuf, lenBuf, entry);
                  log.info(`[Proxy] Injected into GetAvailableModels: ${displayName} => ${placeholderId}`);
                }

                const newMsgBody = Buffer.concat(newParts);
                const newHeader = Buffer.alloc(5);
                newHeader[0] = flags;
                newHeader.writeUInt32BE(newMsgBody.length, 1);
                modifiedBuf = Buffer.concat([newHeader, newMsgBody]);
              }
            }
          }
        } catch (err) {
          log.error('[Proxy] Failed to inject models into GetAvailableModels:', err);
        }
      }

      if (
        safeWriteHead(res, lsRes.statusCode || 200, {
          'Content-Type': 'application/grpc-web+proto',
          'Content-Length': String(modifiedBuf.length),
        })
      ) {
        res.end(modifiedBuf);
      }
    });

    lsRes.on('error', (err) => {
      if (stoppingProxy || res.destroyed || res.socket?.destroyed) return;
      log.error('[Proxy] LS error for GetAvailableModels:', err.message);
      if (safeWriteHead(res, 502)) {
        res.end();
      }
    });
    lsRes.on('aborted', () => {
      if (stoppingProxy || res.destroyed || res.socket?.destroyed) return;
      if (safeWriteHead(res, 502)) {
        res.end();
      }
    });
  });

  lsReq.setTimeout(30_000, () => {
    log.error('[Proxy] GetAvailableModels forward timed out');
    lsReq.destroy();
    if (safeWriteHead(res, 504)) {
      res.end();
    }
  });

  lsReq.on('error', (err) => {
    if (stoppingProxy || res.destroyed || res.socket?.destroyed) return;
    log.error('[Proxy] GetAvailableModels forward error:', err.message);
    if (safeWriteHead(res, 502)) {
      res.end();
    }
  });

  trackUpstream(lsReq);
  lsReq.write(reqBody);
  lsReq.end();
}

// ─── Main Request Handler ─────────────────────────────────────────────────

function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  let requestUrl: URL;
  try {
    req.url = (req.url || '/').replace(/^.*\/dummy_path_padding/, '');
    // Strip binary patch padding (from LS hostname replacement)
    req.url = req.url.replace(/\/v1internal\/x{7}/, '');
    // This listener routes fixed upstreams; authority-form targets must never replace them.
    if (!req.url.startsWith('/') || /^[\\/]{2}/.test(req.url)) throw new Error('Invalid target');
    requestUrl = new URL(req.url, 'http://localhost');
  } catch {
    if (safeWriteHead(res, 400, { 'Content-Type': 'application/json' })) {
      res.end(JSON.stringify({ error: { message: 'Invalid request target' } }));
    }
    return;
  }

  // Health check
  if (req.method === 'GET' && (req.url === '/health' || req.url === '/healthz')) {
    const memUsage = process.memoryUsage();
    if (safeWriteHead(res, 200, { 'Content-Type': 'application/json' })) {
      res.end(
        JSON.stringify({
          status: 'ok',
          uptime: process.uptime(),
          port: proxyPort,
          memory: {
            rssMB: Math.round(memUsage.rss / 1024 / 1024),
            heapUsedMB: Math.round(memUsage.heapUsed / 1024 / 1024),
            heapTotalMB: Math.round(memUsage.heapTotal / 1024 / 1024),
          },
          state: {
            activeStreamContexts: activeStreamContexts.size,
            modelToolCallIds: modelToolCallIds.size,
            translatedToolCalls: translatedToolCalls.size,
            modelReasoningContent: modelReasoningContent.size,
          },
          timestamp: new Date().toISOString(),
        }),
      );
    }
    return;
  }

  if (req.method === 'GET' && requestUrl.pathname === '/metrics') {
    if (safeWriteHead(res, 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })) {
      res.end(JSON.stringify(getProxyMetrics()));
    }
    return;
  }

  // P0-4: Enforce maximum request body size to prevent memory exhaustion DoS while
  // allowing large multimodal payloads (high-resolution images, attachments).
  const MAX_BODY_SIZE = 100 * 1024 * 1024; // 100 MB
  let bodyLength = 0;
  let bodyRejected = false;

  const bodyChunks: Buffer[] = [];
  req.on('data', (chunk) => {
    bodyLength += chunk.length;
    if (bodyLength > MAX_BODY_SIZE) {
      if (!bodyRejected) {
        bodyRejected = true;
        log.warn(`[Proxy] Request body exceeds ${MAX_BODY_SIZE / 1024 / 1024}MB limit (${req.method} ${req.url})`);
        if (safeWriteHead(res, 413, { 'Content-Type': 'application/json', Connection: 'close' })) {
          res.end(
            JSON.stringify({ error: { message: `Request body too large. Maximum: ${MAX_BODY_SIZE / 1024 / 1024}MB` } }),
          );
        }
        req.destroy();
      }
      return;
    }
    bodyChunks.push(chunk);
  });
  req.on('end', () => {
    if (bodyRejected || rejectDuringShutdown(res)) return;

    const fullBody = Buffer.concat(bodyChunks);
    const bodyStr = fullBody.toString('utf-8');

    log.info(`[Proxy] Request: ${req.method} ${req.url}`);

    // 0a. Serve MITM UI assets (/main.js + live provider map)
    if (req.method === 'GET' && req.url!.startsWith('/_ui/custom-providers.json')) {
      const map = getUiMitm()?.buildCustomProviderMap(loadCustomModels()) || {};
      if (
        safeWriteHead(res, 200, {
          'Content-Type': 'application/json; charset=utf-8',
          ...uiCorsHeaders(req),
          'Cache-Control': 'no-store',
        })
      ) {
        res.end(JSON.stringify(map));
      }
      return;
    }

    if (req.method === 'GET' && req.url!.startsWith('/_ui/main.js')) {
      const cors = uiCorsHeaders(req);
      const lsPort = currentLanguageServerPort();
      if (!lsPort) {
        if (safeWriteHead(res, 503, { 'Content-Type': 'application/javascript; charset=utf-8', ...cors })) {
          res.end('console.error("[Model Patch] Language server port unavailable");');
        }
        return;
      }
      const preferHttp = requestUrl.searchParams.get('p') === 'http';
      const fetchMainJs = (useHttp: boolean, allowFallback: boolean) => {
        const client = useHttp ? http : https;
        const reqOpts: https.RequestOptions = {
          host: '127.0.0.1',
          port: lsPort,
          path: '/main.js',
          method: 'GET',
          headers: { 'accept-encoding': 'identity' },
          ...(useHttp ? {} : { rejectUnauthorized: false }),
        };
        const lsReq = client.request(reqOpts, (lsRes) => {
          const chunks: Buffer[] = [];
          let failed = false;
          const failLsRes = (err?: unknown) => {
            if (failed) return;
            failed = true;
            if (err) log.error('[Proxy] Error reading /main.js response from language server:', err);
            if (safeWriteHead(res, 502, { 'Content-Type': 'application/javascript; charset=utf-8', ...cors })) {
              res.end('console.error("[Model Patch] Error reading /main.js");');
            }
            lsRes.destroy();
          };
          lsRes.once('error', failLsRes);
          lsRes.once('aborted', () => failLsRes());
          lsRes.on('data', (chunk: Buffer) => chunks.push(chunk));
          lsRes.on('end', () => {
            if (failed || stoppingProxy) return;
            const rawBuffer = Buffer.concat(chunks);
            try {
              const raw = rawBuffer.toString('utf8');
              const uiMitm = getUiMitm();
              const providerMap = uiMitm ? uiMitm.buildCustomProviderMap(loadCustomModels()) : {};
              const { code, patched, missed } = uiMitm
                ? uiMitm.patchMainJsModelSelector(raw, proxyPort, providerMap, getUiMitmToken())
                : { code: raw, patched: false, missed: [] };
              log.info(`[Proxy] Served MITM /main.js (patched=${patched}, providers=${Object.keys(providerMap).length})`);
              if (missed.length)
                log.warn(`[Proxy] main.js effort patches not applicable to this build: ${missed.join(', ')}`);
              if (
                safeWriteHead(res, lsRes.statusCode || 200, {
                  'Content-Type': 'application/javascript; charset=utf-8',
                  ...cors,
                  'Cache-Control': 'no-store',
                })
              ) {
                res.end(code);
              }
            } catch (err) {
              log.error('[Proxy] Failed to patch /main.js; serving unpatched fallback:', err);
              // Return HTTP 200 (not 500) so Chromium still executes the unpatched fallback bundle.
              if (
                safeWriteHead(res, lsRes.statusCode || 200, {
                  'Content-Type': 'application/javascript; charset=utf-8',
                  ...cors,
                  'Cache-Control': 'no-store',
                })
              ) {
                res.end(rawBuffer);
              }
            }
          });
        });
        lsReq.setTimeout(15_000, () => {
          lsReq.destroy();
          if (safeWriteHead(res, 504, { 'Content-Type': 'application/javascript; charset=utf-8', ...cors })) {
            res.end('console.error("[Model Patch] Timed out fetching /main.js");');
          }
        });
        lsReq.on('error', (err) => {
          if (allowFallback) {
            fetchMainJs(!useHttp, false);
            return;
          }
          log.error('[Proxy] Failed to fetch /main.js from language server:', err.message);
          if (safeWriteHead(res, 502, { 'Content-Type': 'application/javascript; charset=utf-8', ...cors })) {
            res.end('console.error("[Model Patch] Failed to fetch /main.js");');
          }
        });
        trackUpstream(lsReq);
        lsReq.end();
      };
      fetchMainJs(preferHttp, true);
      return;
    }

    // 0. Intercept GetAvailableModels (redirected from Electron webRequest)
    if (req.url!.startsWith('/GetAvailableModels')) {
      const gavParsed = new URL(req.url!, 'http://127.0.0.1');
      const lsUrl = gavParsed.searchParams.get('ls');
      if (lsUrl) {
        handleGetAvailableModelsProxy(res, fullBody, lsUrl);
        return;
      }
      if (safeWriteHead(res, 400, { 'Content-Type': 'application/json' })) {
        res.end(JSON.stringify({ error: 'Missing ls parameter' }));
      }
      return;
    }

    // 1. Intercept /v1internal:fetchAvailableModels
    if (req.url!.includes('/v1internal:fetchAvailableModels')) {
      log.info('[Proxy] Intercepting fetchAvailableModels request');
      const routing = cloudCodeRouting;
      if (!routing) {
        forwardCloudCodeCatalog(req, res, fullBody, 'https://daily-cloudcode-pa.googleapis.com');
        return;
      }
      // Ask Google for the catalog on the same account endpoint as generation. Without a
      // known route (for example after a proxy restart) a daily-tier account would be sent
      // to production and could lose its native models. A failed lookup keeps the old default.
      const controller = new AbortController();
      const cancel = () => controller.abort();
      res.once('close', cancel);
      void routing
        .resolveForGeneration(req.headers, fullBody, controller.signal)
        .catch(() => routing.resolve(req.headers))
        .then((origin) => {
          res.off('close', cancel);
          if (!res.destroyed && !res.writableEnded) forwardCloudCodeCatalog(req, res, fullBody, origin);
        });
      return;
    }

    // 1b. Intercept /v1internal:listExperiments when at least one enabled model opts into nativeRoles
    if (req.url!.includes('/v1internal:listExperiments')) {
      const roleIds = optedInOrchestratorRoleIds();
      if (roleIds.orchestrators.length > 0 || roleIds.executors.length > 0) {
        log.info('[Proxy] Intercepting listExperiments request for opted-in Orchestrator/Executor roles');
        const routing = cloudCodeRouting;
        if (!routing) {
          forwardCloudCodeExperiments(req, res, fullBody, 'https://daily-cloudcode-pa.googleapis.com', roleIds);
          return;
        }
        const controller = new AbortController();
        const cancel = () => controller.abort();
        res.once('close', cancel);
        void routing
          .resolveForGeneration(req.headers, fullBody, controller.signal)
          .catch(() => routing.resolve(req.headers))
          .then((origin) => {
            res.off('close', cancel);
            if (!res.destroyed && !res.writableEnded) {
              forwardCloudCodeExperiments(req, res, fullBody, origin, roleIds);
            }
          });
        return;
      }
    }

    // 2. Intercept /v1beta/models or /v1/models list request
    if (req.method === 'GET' && (req.url!.endsWith('/models') || req.url!.includes('/models?'))) {
      log.info('[Proxy] Intercepting models list request');

      const targetUrl = 'https://generativelanguage.googleapis.com';
      const parsedUrl = new URL(req.url!, targetUrl);
      const mdlHeaders: Record<string, string | string[] | undefined> = {
        ...(req.headers as Record<string, string | string[] | undefined>),
      };
      mdlHeaders['host'] = 'generativelanguage.googleapis.com';
      delete mdlHeaders['connection'];
      delete mdlHeaders['accept-encoding'];

      const mdlOptions: https.RequestOptions = { method: 'GET', headers: mdlHeaders as Record<string, string> };

      let modelsResponded = false;
      const sendCustomOnlyModels = (withLimits = false) => {
        if (modelsResponded || stoppingProxy) return;
        modelsResponded = true;
        const customModels = loadCustomModels();
        const mappedCustom = customModels.map((m) =>
          withLimits
            ? {
                name: m.name,
                version: '1.0',
                displayName: m.displayName,
                description: m.description,
                ...getAdvertisedModelCapabilities(m),
                inputTokenLimit: detectModelCapabilities(m).maxTokens,
                outputTokenLimit: detectModelCapabilities(m).maxOutputTokens,
                supportedGenerationMethods: ['generateContent', 'countTokens'],
              }
            : {
                name: m.name,
                displayName: m.displayName,
                description: m.description,
                ...getAdvertisedModelCapabilities(m),
                supportedGenerationMethods: ['generateContent'],
              },
        );
        if (safeWriteHead(res, 200, { 'Content-Type': 'application/json' })) {
          res.end(JSON.stringify({ models: mappedCustom }));
        }
      };

      const googleReq = https.request(parsedUrl, mdlOptions, (googleRes) => {
        const googleChunks: Buffer[] = [];
        // A catalog response is small; never buffer an unbounded upstream body or
        // keep a socket alive after the client has gone away.
        const GOOGLE_MODELS_MAX_BYTES = 4 * 1024 * 1024;
        let googleBytes = 0;
        const abortGoogleModels = () => {
          googleReq.destroy();
          googleRes.destroy();
        };
        if (typeof res.once === 'function') {
          res.once('close', () => {
            if (!res.writableEnded) abortGoogleModels();
          });
        }
        googleRes.once('error', (err) => {
          log.error('[Proxy] Google models list response error:', err);
          sendCustomOnlyModels(false);
          googleRes.destroy();
        });
        googleRes.once('aborted', () => {
          sendCustomOnlyModels(false);
        });
        googleRes.on('data', (chunk: Buffer | string) => {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          googleBytes += bytes.length;
          if (googleBytes > GOOGLE_MODELS_MAX_BYTES) {
            log.error('[Proxy] Google models list response exceeded the size cap');
            if (!modelsResponded) sendCustomOnlyModels(true);
            abortGoogleModels();
            return;
          }
          googleChunks.push(bytes);
        });
        googleRes.on('end', () => {
          if (modelsResponded || stoppingProxy) return;
          try {
            const googleJson = JSON.parse(Buffer.concat(googleChunks).toString('utf8')) as { models?: unknown[] };
            const customModels = loadCustomModels();

            const mappedCustom = customModels.map((m) => ({
              name: m.name,
              version: '1.0',
              displayName: m.displayName,
              description: m.description,
              ...getAdvertisedModelCapabilities(m),
              inputTokenLimit: detectModelCapabilities(m).maxTokens,
              outputTokenLimit: detectModelCapabilities(m).maxOutputTokens,
              supportedGenerationMethods: ['generateContent', 'countTokens'],
              temperature: 0.7,
              topP: 0.9,
              topK: 40,
            }));

            if (googleJson.models) {
              googleJson.models = [...mappedCustom, ...googleJson.models];
            } else {
              log.warn(
                `[Proxy] Google model list returned no models (HTTP ${googleRes.statusCode || 'unknown'}); listing saved models only.`,
              );
              googleJson.models = mappedCustom;
            }

            modelsResponded = true;
            if (safeWriteHead(res, 200, { 'Content-Type': 'application/json' })) {
              res.end(JSON.stringify(googleJson));
            }
          } catch (err) {
            log.error('[Proxy] Google list models failed, returning custom models list only:', err);
            sendCustomOnlyModels(true);
          }
        });
      });

      // Install before response headers arrive so stalled connections still fall back within 30s.
      googleReq.setTimeout(30_000, () => {
        log.error('[Proxy] Models list forward request timed out');
        googleReq.destroy();
        sendCustomOnlyModels(false);
      });

      googleReq.on('error', (err) => {
        if (stoppingProxy || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
        log.error('[Proxy] Google models list request error:', err);
        sendCustomOnlyModels(false);
      });
      trackUpstream(googleReq);
      googleReq.end();
      return;
    }

    // 3. Intercept Cloud Code generation stream or non-stream requests
    const isCloudCodeStream =
      req.url!.includes('/v1internal:streamGenerateContent') || req.url!.includes('/v1internal:generateContent');
    if (req.method === 'POST' && isCloudCodeStream) {
      try {
        const reqJson = JSON.parse(bodyStr) as Record<string, unknown>;
        const modelName = reqJson.model;
        const modelId = reqJson.modelId ?? reqJson.model_id;
        log.info(
          `[Proxy] Cloud Code generation request model: ${modelName}, modelId: ${modelId}, url: ${req.url}, bodyKeys: ${Object.keys(reqJson).join(',')}`,
        );
        {
          const customModels = loadCustomModels();
          const actualGeminiBody = { ...((reqJson.request || reqJson) as GeminiRequestBody) };
          if (typeof reqJson.sessionId === 'string') actualGeminiBody.sessionId = reqJson.sessionId;
          if (typeof reqJson.conversationId === 'string') actualGeminiBody.conversationId = reqJson.conversationId;
          if (!actualGeminiBody.labels && reqJson.labels && typeof reqJson.labels === 'object')
            actualGeminiBody.labels = reqJson.labels as Record<string, unknown>;
          const requestMatchedModel = matchCustomModel(customModels, modelName, modelId);
          const prepared = subagentRouting.prepareRequest(
            actualGeminiBody,
            (selector) => resolveConfiguredSubagentModel(customModels, selector)?.name,
            requestMatchedModel?.name,
          );
          const matchedCustomModel = prepared.modelName
            ? resolveConfiguredSubagentModel(customModels, prepared.modelName)
            : requestMatchedModel;
          if (matchedCustomModel) {
            log.info(
              `[Proxy] Intercepting Cloud Code generation for custom model: ${modelName} => ${matchedCustomModel.displayName}`,
            );
            const isStream = req.url!.includes('streamGenerateContent') || req.url!.includes('alt=sse');
            // Resolve fileData URIs then route to translator
            resolveFileData(
              prepared.body as GeminiRequestBody,
              req.headers as Record<string, string | string[] | undefined>,
              res,
            ).then(() => {
              handleCustomModelRequest(
                res,
                matchedCustomModel,
                prepared.body as GeminiRequestBody,
                isStream,
                true,
                prepared,
              );
            });
            return;
          }
          // Restore history and expose custom subagent selectors to native parents,
          // preserving the original placement of Cloud Code envelope metadata.
          notifyCompactionIfNeeded(
            actualGeminiBody,
            String(modelName || 'Antigravity'),
            false,
            prepared.context.conversationId,
          );
          const nativeBody = {
            ...((reqJson.request || reqJson) as Record<string, unknown>),
            contents: prepared.body.contents,
            tools: prepared.body.tools,
          };
          const forwarded = reqJson.request ? { ...reqJson, request: nativeBody } : { ...reqJson, ...nativeBody };
          proxyToGoogle(
            req,
            res,
            Buffer.from(JSON.stringify(forwarded)),
            hasSubagentTool(actualGeminiBody)
              ? {
                  context: prepared.context,
                  resolve: (selector) => resolveConfiguredSubagentModel(customModels, selector)?.name,
                }
              : undefined,
          );
          return;
        }
      } catch (err) {
        if (err instanceof SubagentRoutingError) {
          if (safeWriteHead(res, err.status, { 'Content-Type': 'application/json' })) {
            res.end(JSON.stringify({ error: { message: err.message } }));
          }
          return;
        }
        log.error('[Proxy] Failed to parse Cloud Code stream body:', err);
        if (safeWriteHead(res, 400, { 'Content-Type': 'application/json' })) {
          res.end(JSON.stringify({ error: { message: 'Invalid Cloud Code generation request body' } }));
        }
        return;
      }
    }

    // 4. Intercept standard generateContent / streamGenerateContent request
    const generateMatch = req.url!.match(/\/(?:v1|v1beta)\/(models\/[^:]+):generateContent/);
    const streamMatch = req.url!.match(/\/(?:v1|v1beta)\/(models\/[^:]+):streamGenerateContent/);

    const isGenerate = !!generateMatch;
    const isStandardStream = !!streamMatch;

    if (req.method === 'POST' && (isGenerate || isStandardStream)) {
      let matchedModelName: string;
      try {
        matchedModelName = decodeURIComponent(isGenerate ? generateMatch![1] : streamMatch![1]);
      } catch {
        if (safeWriteHead(res, 400, { 'Content-Type': 'application/json' })) {
          res.end(JSON.stringify({ error: { message: 'Invalid model URL encoding' } }));
        }
        return;
      }
      const customModels = loadCustomModels();
      try {
        const geminiBody = JSON.parse(bodyStr) as GeminiRequestBody;
        const requestMatchedModel = matchCustomModel(customModels, matchedModelName);
        const prepared = subagentRouting.prepareRequest(
          geminiBody,
          (selector) => resolveConfiguredSubagentModel(customModels, selector)?.name,
          requestMatchedModel?.name,
        );
        const matchedCustomModel = prepared.modelName
          ? resolveConfiguredSubagentModel(customModels, prepared.modelName)
          : requestMatchedModel;
        if (matchedCustomModel) {
          resolveFileData(
            prepared.body as GeminiRequestBody,
            req.headers as Record<string, string | string[] | undefined>,
            res,
          ).then(() => {
            handleCustomModelRequest(
              res,
              matchedCustomModel,
              prepared.body as GeminiRequestBody,
              isStandardStream,
              false,
              prepared,
            );
          });
          return;
        }
        proxyToGoogle(
          req,
          res,
          Buffer.from(JSON.stringify({ ...geminiBody, contents: prepared.body.contents, tools: prepared.body.tools })),
          hasSubagentTool(geminiBody)
            ? {
                context: prepared.context,
                resolve: (selector) => resolveConfiguredSubagentModel(customModels, selector)?.name,
              }
            : undefined,
        );
        return;
      } catch (e) {
        log.error('[Proxy] JSON parse error in request body:', e);
        if (safeWriteHead(res, e instanceof SubagentRoutingError ? e.status : 400, { 'Content-Type': 'application/json' })) {
          res.end(
            JSON.stringify({
              error: { message: e instanceof SubagentRoutingError ? e.message : 'Invalid JSON request body' },
            }),
          );
        }
        return;
      }
    }

    // 5. Fallback: transparent proxy to Google
    proxyToGoogle(req, res, fullBody);
  });
}

// ─── Server Start/Stop ────────────────────────────────────────────────────

export async function startProxy(options: ProxyStartOptions = {}): Promise<number> {
  if (stoppingProxy) await stoppingProxy;
  if (server?.listening && proxyPort) return proxyPort;
  if (startingProxy) return startingProxy;

  if (options.port !== undefined && (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535)) {
    throw new Error('Proxy port must be an integer between 1 and 65535');
  }
  if (
    options.shutdownGraceMs !== undefined &&
    (!Number.isInteger(options.shutdownGraceMs) || options.shutdownGraceMs < 0 || options.shutdownGraceMs > 60000)
  ) {
    throw new Error('Proxy shutdown grace must be an integer between 0 and 60000 milliseconds');
  }
  serviceDataDirectory = options.dataDirectory ? path.resolve(options.dataDirectory) : undefined;
  setModelHealthDataDirectory(serviceDataDirectory);
  loadHealthCache(serviceDataDirectory);
  // Non-blocking background health check of configured models (smart paced, deduplicated)
  try {
    if (fs.existsSync(getCustomModelsPath())) {
      checkAllModelsHealth(loadCustomModels());
    }
  } catch {}
  languageServerRoutingEnabled = options.allowLanguageServerRouting !== false;
  shutdownGraceMs = options.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS;
  cloudCodeRouting = options.ideCloudCodeRouting ? new CloudCodeRouting() : undefined;
  const requiredPort = options.port ?? getRequiredProxyPort(require('electron').app.getAppPath());
  const newServer = http.createServer((req, res) => {
    if (!guardLoopbackRequest(req, res, currentLanguageServerPort())) return;
    // Already-connected clients can pipeline another request while the listener drains.
    // Do not start new upstream work after cancellation has begun.
    if (rejectDuringShutdown(res)) return;
    if (!options.handleManagement?.(req, res)) handleRequest(req, res);
  });
  server = newServer;
  startCleanupInterval();
  startingProxy = listenProxy(newServer, requiredPort ?? 50999, requiredPort === undefined)
    .then((port) => {
      proxyPort = port;
      log.info(`[Proxy] Server listening on http://127.0.0.1:${proxyPort}`);
      return proxyPort;
    })
    .catch((error) => {
      stopCleanupInterval();
      server = null;
      proxyPort = 0;
      log.error('[Proxy] Startup failed:', error);
      throw error;
    })
    .finally(() => {
      startingProxy = null;
    });
  return startingProxy;
}

export function stopProxy(): Promise<void> {
  if (stoppingProxy) return stoppingProxy;
  stoppingProxy = (async () => {
    // A shutdown requested during startup must also close the listener once ready.
    if (startingProxy) {
      try {
        await startingProxy;
      } catch {
        // A failed start already cleared its server and cleanup interval.
      }
    }
    stopCleanupInterval();
    stopCustomRequests();
    cloudCodeRouting?.clear();
    if (server) {
      const closingServer = server;
      await new Promise<void>((resolve) => {
        // Native upstream streams and incomplete HTTP bodies are not necessarily
        // canceled by stopCustomRequests. Never let them hold application quit open.
        const timer = setTimeout(() => {
          closingServer.closeAllConnections();
          stopUpstreams();
        }, shutdownGraceMs);
        timer.unref();
        closingServer.close(() => {
          clearTimeout(timer);
          resolve();
        });
      });
      log.info('[Proxy] Server stopped');
    }
    // A disconnected downstream or buffered catalogue response may leave an
    // upstream alive even after the inbound listener has finished closing.
    stopUpstreams();
    // Final native responses may create routing markers while shutdown drains.
    subagentRouting.clear();
    server = null;
    proxyPort = 0;
  })().finally(() => {
    stoppingProxy = null;
  });
  return stoppingProxy;
}

export function getProxyPort(): number {
  return proxyPort;
}
