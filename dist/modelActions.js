"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.createModelActions = createModelActions;
const modelStore_1 = require("./modelStore");
const providers_1 = require("./providers");
const schemaValidator_1 = require("./schemaValidator");
const diagnostics_1 = require("./diagnostics");
const path = __importStar(require("node:path"));
const modelIdentity_1 = require("./modelIdentity");
const modelUtils_1 = require("./proxy/modelUtils");
const customRequest_1 = require("./proxy/customRequest");
const circuitBreaker_1 = require("./proxy/circuitBreaker");
const chatContext_1 = require("./chatContext");
const modelCapabilities_1 = require("./modelCapabilities");
const promptSections_1 = require("./proxy/promptSections");
const modelHealth_1 = require("./proxy/modelHealth");
const ENCRYPTED_SECRET_RE = /^(enc:|local-gcm:|fallback:)/;
const VALID_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const EFFORT_DISPLAY_LABELS = {
    minimal: 'Minimal',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'XHigh',
    max: 'Max',
};
const EFFORT_THINKING_BUDGETS = {
    minimal: 512,
    low: 1024,
    medium: 4096,
    high: 8192,
    xhigh: 16384,
    max: 32768,
};
const EFFORT_DISPLAY_SUFFIX_RE = /\s*\((?:minimal|low|medium|high|xhigh|extra|max)\)\s*$/i;
const EFFORT_NAME_SUFFIX_RE = /-(?:minimal|low|medium|high|xhigh|max)$/i;
const TRANSIENT_MODEL_FIELDS = [
    'originalName',
    'copyFrom',
    'apiKeyLength',
    'configIndex',
    'isRecent',
    'nativeCatalogId',
    'nativeModelId',
    'nativePickerAvailable',
    'nativePickerError',
    'nativeContextWindow',
    'nativeMaxOutputTokens',
    'nativeModelExperiments',
];
function normalizeModelName(name) {
    const trimmed = name.trim();
    return trimmed.startsWith('models/') ? trimmed : `models/${trimmed}`;
}
function stripTransientFields(model) {
    const cleaned = { ...model };
    for (const field of TRANSIENT_MODEL_FIELDS) {
        delete cleaned[field];
    }
    return cleaned;
}
function decryptModelForHealth(model, codec) {
    const copy = { ...model };
    if (typeof model.apiKey === 'string' && model.apiKey && model.apiKey !== 'none') {
        if (model.encrypted || ENCRYPTED_SECRET_RE.test(model.apiKey)) {
            copy.apiKey = codec.decryptString(model.apiKey);
            copy.encrypted = false;
        }
    }
    if (model.customHeaders && typeof model.customHeaders === 'object' && !Array.isArray(model.customHeaders)) {
        const rawHeaders = model.customHeaders;
        const decryptedHeaders = {};
        for (const [k, v] of Object.entries(rawHeaders)) {
            if (typeof v !== 'string')
                continue;
            decryptedHeaders[k] = model.encryptedHeaders || ENCRYPTED_SECRET_RE.test(v) ? codec.decryptString(v) : v;
        }
        copy.customHeaders = decryptedHeaders;
        copy.encryptedHeaders = false;
    }
    return copy;
}
function createModelActions(manager) {
    return {
        'storage:get-custom-models': () => {
            const rawModels = manager.store.read();
            const models = rawModels.map(modelStore_1.redactModel);
            const uniqueModels = [];
            const seenNames = new Set();
            for (const model of models) {
                if (typeof model.name === 'string' && model.name && !seenNames.has(model.name)) {
                    seenNames.add(model.name);
                    uniqueModels.push(model);
                }
            }
            // The proxy and both management transports share the same persistent
            // native identity registry. Do not regenerate enum IDs in the renderer.
            let identities = [];
            let identityError;
            try {
                identities = (0, modelIdentity_1.allocateModelIdentities)(path.dirname(manager.store.filename), uniqueModels);
            }
            catch (error) {
                // Listing/editing saved providers remains possible when the identity
                // registry is unavailable; native injection must fail closed.
                identityError =
                    (error instanceof Error ? error.message.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 512) : '') ||
                        'Native model identity metadata is unavailable. Retry after resolving the local metadata error.';
            }
            const byName = new Map(identities.map((identity) => [identity.name, identity]));
            const recent = [...new Set([...(0, modelHealth_1.getRecentModels)(), ...(0, diagnostics_1.getRecentModelNames)()])];
            const rank = (name) => {
                const index = recent.indexOf(name);
                return index < 0 ? recent.length : index;
            };
            const assignedNames = new Set();
            return models
                .map((model, configIndex) => {
                const isFirstOccurrence = typeof model.name === 'string' && model.name.length > 0 && !assignedNames.has(model.name);
                if (isFirstOccurrence)
                    assignedNames.add(model.name);
                const identity = isFirstOccurrence ? byName.get(model.name) : undefined;
                const capabilities = (0, modelUtils_1.nativeCatalogCapabilities)(model);
                const rawModel = rawModels[configIndex];
                let apiKeyLength;
                if (rawModel && typeof rawModel.apiKey === 'string' && rawModel.apiKey && rawModel.apiKey !== 'none') {
                    try {
                        const decrypted = (0, modelStore_1.decodeSecret)(rawModel.apiKey, manager.store.codec);
                        if (decrypted && decrypted !== 'none')
                            apiKeyLength = decrypted.length;
                    }
                    catch {
                        // Omit apiKeyLength if the stored key cannot be decrypted on this machine.
                    }
                }
                return {
                    ...model,
                    ...(apiKeyLength !== undefined ? { apiKeyLength } : {}),
                    configIndex,
                    isRecent: (0, modelHealth_1.isRecentModel)(model.name) || recent.slice(0, 3).includes(model.name),
                    nativeCatalogId: identity?.catalogId,
                    nativeModelId: identity?.placeholderId,
                    nativePickerAvailable: !!identity?.placeholderId,
                    nativeContextWindow: capabilities.maxTokens,
                    nativeMaxOutputTokens: capabilities.maxOutputTokens,
                    nativeModelExperiments: (0, modelUtils_1.nativeModelExperiments)(model),
                    nativePickerError: identity?.placeholderId
                        ? undefined
                        : !isFirstOccurrence
                            ? 'Duplicate model name in configuration; only the first entry is active in the native picker.'
                            : identityError ||
                                'Native model picker capacity reached; direct API alias remains available. 651 supported slots include native reservations and retained deleted models.',
                };
            })
                .sort((a, b) => rank(a.name) - rank(b.name));
        },
        'storage:save-custom-model': (model) => {
            if (model && typeof model === 'object' && !Array.isArray(model)) {
                const cleaned = { ...model };
                delete cleaned.apiKeyLength;
                delete cleaned.configIndex;
                delete cleaned.isRecent;
                return manager.saveModel(cleaned);
            }
            return manager.saveModel(model);
        },
        'storage:reveal-api-key': (name) => {
            if (typeof name !== 'string' || !name.trim()) {
                return { success: false, error: 'Model name is required' };
            }
            const trimmed = name.trim();
            const target = manager.store.read().find((m) => m.name === trimmed);
            if (!target) {
                return { success: false, error: 'Model not found' };
            }
            if (typeof target.apiKey !== 'string' || !target.apiKey || target.apiKey === 'none') {
                return { success: true, apiKey: '' };
            }
            try {
                const decrypted = (0, modelStore_1.decodeSecret)(target.apiKey, manager.store.codec);
                return { success: true, apiKey: decrypted === 'none' ? '' : decrypted };
            }
            catch (error) {
                return { success: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        'storage:sync-model-efforts': (payload) => {
            try {
                if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
                    return { success: false, error: 'Invalid sync-model-efforts payload' };
                }
                const { baseModel, efforts, existingVariantNames } = payload;
                if (!baseModel || typeof baseModel !== 'object' || Array.isArray(baseModel)) {
                    return { success: false, error: 'baseModel is required' };
                }
                if (!Array.isArray(efforts)) {
                    return { success: false, error: 'efforts must be an array' };
                }
                const uniqueEfforts = [];
                const seenEfforts = new Set();
                for (const item of efforts) {
                    if (typeof item !== 'string') {
                        return { success: false, error: `Invalid reasoning effort: ${String(item)}` };
                    }
                    const normalized = item.trim().toLowerCase();
                    if (!VALID_EFFORTS.includes(normalized)) {
                        return { success: false, error: `Invalid reasoning effort: ${item}` };
                    }
                    if (!seenEfforts.has(normalized)) {
                        seenEfforts.add(normalized);
                        uniqueEfforts.push(normalized);
                    }
                }
                if (typeof baseModel.name !== 'string' || !baseModel.name.trim()) {
                    return { success: false, error: 'Model name is required' };
                }
                const prefixedName = normalizeModelName(baseModel.name);
                if (prefixedName === 'models/') {
                    return { success: false, error: 'Model name is required' };
                }
                const strippedStem = prefixedName.replace(EFFORT_NAME_SUFFIX_RE, '');
                const baseNameStem = strippedStem !== 'models/' ? strippedStem : prefixedName;
                const normalizedExisting = [];
                if (Array.isArray(existingVariantNames)) {
                    const seenExisting = new Set();
                    for (const rawVariant of existingVariantNames) {
                        if (typeof rawVariant !== 'string' || !rawVariant.trim())
                            continue;
                        const norm = normalizeModelName(rawVariant);
                        if (norm !== 'models/' && !seenExisting.has(norm)) {
                            seenExisting.add(norm);
                            normalizedExisting.push(norm);
                        }
                    }
                }
                const rawModels = manager.store.read();
                const candidateNames = [];
                for (const candidate of [baseModel.originalName, baseModel.copyFrom, prefixedName, ...normalizedExisting]) {
                    if (typeof candidate === 'string' && candidate.trim()) {
                        const norm = normalizeModelName(candidate);
                        if (!candidateNames.includes(norm))
                            candidateNames.push(norm);
                    }
                }
                const credentialSource = candidateNames
                    .map((candidate) => rawModels.find((m) => m.name === candidate))
                    .find((found) => !!found);
                const cleanBase = stripTransientFields(baseModel);
                if (credentialSource &&
                    typeof cleanBase.apiUrl === 'string' &&
                    typeof credentialSource.apiUrl === 'string') {
                    let originChanged = false;
                    try {
                        originChanged = new URL(cleanBase.apiUrl).origin !== new URL(credentialSource.apiUrl).origin;
                    }
                    catch {
                        // Invalid URL will be rejected by validateCustomModel below.
                    }
                    if (cleanBase.provider !== credentialSource.provider || originChanged) {
                        if ((credentialSource.apiKey &&
                            credentialSource.apiKey !== 'none' &&
                            (!cleanBase.apiKey || (0, modelStore_1.isMaskedSecret)(cleanBase.apiKey))) ||
                            Object.values(cleanBase.customHeaders || {}).some(modelStore_1.isMaskedSecret)) {
                            return { success: false, error: 'Enter fresh credentials when changing the provider or server address' };
                        }
                    }
                }
                // Resolve masked API key from existing saved model/variant
                if ((0, modelStore_1.isMaskedSecret)(cleanBase.apiKey) || cleanBase.apiKey === undefined) {
                    if ((0, modelStore_1.isMaskedSecret)(cleanBase.apiKey) && (!credentialSource?.apiKey || credentialSource.apiKey === 'none')) {
                        return { success: false, error: 'Enter a key for this new model' };
                    }
                    if (credentialSource?.apiKey && credentialSource.apiKey !== 'none') {
                        cleanBase.apiKey = (0, modelStore_1.decodeSecret)(credentialSource.apiKey, manager.store.codec);
                    }
                    else {
                        cleanBase.apiKey = '';
                    }
                }
                // Resolve masked customHeaders from existing saved model/variant
                if (cleanBase.customHeaders && typeof cleanBase.customHeaders === 'object' && !Array.isArray(cleanBase.customHeaders)) {
                    const oldHeaders = (credentialSource?.customHeaders || {});
                    const resolvedHeaders = {};
                    for (const [key, value] of Object.entries(cleanBase.customHeaders)) {
                        if ((0, modelStore_1.isMaskedSecret)(value)) {
                            if (!oldHeaders[key]) {
                                return { success: false, error: `Enter a value for header ${key}` };
                            }
                            resolvedHeaders[key] =
                                credentialSource?.encryptedHeaders || ENCRYPTED_SECRET_RE.test(oldHeaders[key])
                                    ? (0, modelStore_1.decodeSecret)(oldHeaders[key], manager.store.codec)
                                    : oldHeaders[key];
                        }
                        else {
                            resolvedHeaders[key] = String(value);
                        }
                    }
                    cleanBase.customHeaders = resolvedHeaders;
                }
                // Resolve masked googleAccounts credentials from existing saved model/variant
                if (Array.isArray(cleanBase.googleAccounts) && Array.isArray(credentialSource?.googleAccounts)) {
                    const previousAccounts = credentialSource.googleAccounts;
                    cleanBase.googleAccounts = cleanBase.googleAccounts.map((account) => {
                        const copy = { ...account };
                        const stored = previousAccounts.find((item) => item.id === copy.id);
                        if (stored) {
                            for (const field of ['accessToken', 'refreshToken', 'clientSecret']) {
                                if ((0, modelStore_1.isMaskedSecret)(copy[field]) && stored[field]) {
                                    copy[field] = credentialSource.encryptedGoogleAccounts
                                        ? (0, modelStore_1.decodeSecret)(stored[field], manager.store.codec)
                                        : stored[field];
                                }
                            }
                        }
                        return copy;
                    });
                }
                const baseDisplayName = String(cleanBase.displayName || cleanBase.externalModelName || baseNameStem.replace(/^models\//, ''))
                    .replace(EFFORT_DISPLAY_SUFFIX_RE, '')
                    .trim();
                const entriesToSave = [];
                if (uniqueEfforts.length === 0) {
                    const targetName = normalizedExisting.length > 0 && EFFORT_NAME_SUFFIX_RE.test(prefixedName) && baseNameStem !== 'models/'
                        ? baseNameStem
                        : prefixedName;
                    const singleEntry = {
                        ...cleanBase,
                        name: targetName,
                        displayName: baseDisplayName,
                    };
                    const validation = (0, schemaValidator_1.validateCustomModel)(singleEntry);
                    if (!validation.valid) {
                        return { success: false, error: validation.error || 'Invalid model configuration' };
                    }
                    entriesToSave.push(singleEntry);
                }
                else {
                    if (cleanBase.supportsThinking === false) {
                        return { success: false, error: 'This model is configured without reasoning support' };
                    }
                    const format = (0, providers_1.resolveApiFormat)(cleanBase.provider, cleanBase.apiFormat);
                    for (const effort of uniqueEfforts) {
                        const variantEntry = {
                            ...cleanBase,
                            name: `${baseNameStem}-${effort}`,
                            displayName: `${baseDisplayName} (${EFFORT_DISPLAY_LABELS[effort]})`,
                            reasoningEffort: effort,
                        };
                        if (format !== 'openai') {
                            const budget = EFFORT_THINKING_BUDGETS[effort];
                            variantEntry.thinkingBudget = budget;
                            variantEntry.maxOutputTokens = Math.max(Number(cleanBase.maxOutputTokens) || 16384, budget + 1024);
                            if (variantEntry.contextWindow && Number(variantEntry.contextWindow) <= Number(variantEntry.maxOutputTokens)) {
                                return {
                                    success: false,
                                    error: 'The configured context window is too small for these thinking budgets. Adjust the model limits first.',
                                };
                            }
                        }
                        const validation = (0, schemaValidator_1.validateCustomModel)(variantEntry);
                        if (!validation.valid) {
                            return { success: false, error: validation.error || 'Invalid model configuration' };
                        }
                        entriesToSave.push(variantEntry);
                    }
                }
                for (const entry of entriesToSave) {
                    manager.saveModel(entry);
                }
                const keptNames = new Set(entriesToSave.map((entry) => entry.name));
                const staleNames = new Set(normalizedExisting);
                if (uniqueEfforts.length > 0 && baseNameStem !== 'models/') {
                    // Converting a single model into effort variants must retire the plain entry and every
                    // sibling variant of the same stem, otherwise the panel shows both the base name and
                    // the new effort group for one model.
                    staleNames.add(prefixedName);
                    staleNames.add(baseNameStem);
                    const escapedStem = baseNameStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    const stemRe = new RegExp(`^${escapedStem}-(?:minimal|low|medium|high|xhigh|max)$`, 'i');
                    for (const saved of rawModels) {
                        if (stemRe.test(saved.name))
                            staleNames.add(saved.name);
                    }
                }
                for (const oldName of staleNames) {
                    if (!keptNames.has(oldName)) {
                        manager.store.delete(oldName);
                    }
                }
                return { success: true, count: entriesToSave.length };
            }
            catch (error) {
                return { success: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        'storage:delete-custom-model': (name) => {
            manager.store.delete(name);
            return { success: true };
        },
        'storage:test-model-connection': manager.testModel,
        'storage:test-model-generation': manager.testGeneration,
        'storage:create-effort-variants': manager.createEffortVariants,
        'storage:get-provider-presets': manager.presets,
        'storage:discover-models': manager.discoverModels,
        'storage:discover-local': manager.discoverLocal,
        'storage:detect-model-capabilities': async (payload) => {
            const ids = Array.isArray(payload)
                ? payload
                : typeof payload === 'string'
                    ? [payload]
                    : [];
            const capabilities = await (0, modelCapabilities_1.detectModelCapabilitiesBatch)(ids.filter((id) => typeof id === 'string'), path.dirname(manager.store.filename));
            return { success: true, capabilities };
        },
        'storage:export-custom-models': () => manager.store.export(),
        'storage:import-custom-models': (payload) => ({ success: true, count: manager.store.import(payload) }),
        'storage:get-gateway': manager.getGateway,
        'storage:save-gateway': manager.saveGateway,
        'storage:test-gateway': manager.testGateway,
        'storage:import-gateway-models': manager.importGatewayModels,
        'storage:open-gateway-dashboard': manager.openDashboard,
        'storage:google-login': manager.googleLogin,
        'storage:google-login-cancel': manager.googleLoginCancel,
        'storage:google-test-account': manager.googleTestAccount,
        'storage:google-account-prepare': manager.googlePrepareAccount,
        'storage:google-pool-status': manager.googlePoolStatus,
        'storage:google-link-account': manager.googleLinkAccount,
        'storage:google-select-account': manager.googleSelectAccount,
        'storage:google-remove-account': manager.googleRemoveAccount,
        'storage:get-diagnostics': diagnostics_1.getDiagnostics,
        'storage:clear-diagnostics': diagnostics_1.clearDiagnostics,
        'storage:get-chat-context-usage': (payload) => (0, chatContext_1.getContextInformation)(payload, path.dirname(manager.store.filename), manager.store.list()),
        'storage:get-prompt-sections': () => ({
            success: true,
            tags: (0, promptSections_1.getAvailableTags)(),
            defaults: (0, promptSections_1.getEffectivePromptDefaults)(),
            config: (0, promptSections_1.loadPromptSectionsConfig)(),
        }),
        'storage:save-prompt-sections': (config) => {
            (0, promptSections_1.savePromptSectionsConfig)(config);
            return { success: true };
        },
        'storage:reset-prompt-sections': () => {
            (0, promptSections_1.savePromptSectionsConfig)({ overrides: {}, enabled: {} });
            return {
                success: true,
                tags: (0, promptSections_1.getAvailableTags)(),
                defaults: (0, promptSections_1.getEffectivePromptDefaults)(),
                config: { overrides: {}, enabled: {} },
            };
        },
        'storage:get-model-health': () => {
            return Object.fromEntries((0, modelHealth_1.getCachedHealthMap)(path.dirname(manager.store.filename)));
        },
        'storage:check-model-health': async (name) => {
            const dataDir = path.dirname(manager.store.filename);
            const rawModels = manager.store.read();
            if (typeof name === 'string' && name.trim()) {
                const trimmed = name.trim();
                const target = rawModels.find((m) => m.name === trimmed);
                if (!target) {
                    return {};
                }
                const decryptedTarget = decryptModelForHealth(target, manager.store.codec);
                const res = await (0, modelHealth_1.pingCustomModel)(decryptedTarget, dataDir);
                return { [target.name]: res };
            }
            const decryptedModels = rawModels.map((m) => decryptModelForHealth(m, manager.store.codec));
            const healthMap = await (0, modelHealth_1.checkAllModelsHealth)(decryptedModels, true, dataDir);
            return Object.fromEntries(healthMap);
        },
        'storage:get-display-settings': () => {
            return (0, modelHealth_1.loadDisplaySettings)(path.dirname(manager.store.filename));
        },
        'storage:save-display-settings': (settings) => {
            const dataDir = path.dirname(manager.store.filename);
            const current = (0, modelHealth_1.loadDisplaySettings)(dataDir);
            const input = settings && typeof settings === 'object' ? settings : {};
            const next = {
                showStatusEmoji: typeof input.showStatusEmoji === 'boolean' ? input.showStatusEmoji : current.showStatusEmoji,
                showProviderName: typeof input.showProviderName === 'boolean' ? input.showProviderName : current.showProviderName === true,
                contextCardStyle: (0, modelHealth_1.isContextCardStyle)(input.contextCardStyle)
                    ? input.contextCardStyle
                    : current.contextCardStyle ?? 'obsidian',
                contextCardAnimateOnOpen: typeof input.contextCardAnimateOnOpen === 'boolean'
                    ? input.contextCardAnimateOnOpen
                    : current.contextCardAnimateOnOpen !== false,
                contextCardAnimDurationMs: typeof input.contextCardAnimDurationMs === 'number' && Number.isFinite(input.contextCardAnimDurationMs)
                    ? input.contextCardAnimDurationMs
                    : current.contextCardAnimDurationMs ?? 1150,
                contextCardWidth: typeof input.contextCardWidth === 'number' && Number.isFinite(input.contextCardWidth)
                    ? input.contextCardWidth
                    : current.contextCardWidth ?? 364,
                contextCardScale: typeof input.contextCardScale === 'number' && Number.isFinite(input.contextCardScale)
                    ? input.contextCardScale
                    : current.contextCardScale ?? 100,
                contextCardShowHistory: typeof input.contextCardShowHistory === 'boolean'
                    ? input.contextCardShowHistory
                    : current.contextCardShowHistory !== false,
                contextCardShowSparkline: typeof input.contextCardShowSparkline === 'boolean'
                    ? input.contextCardShowSparkline
                    : current.contextCardShowSparkline !== false,
                contextCardShowSession: typeof input.contextCardShowSession === 'boolean'
                    ? input.contextCardShowSession
                    : current.contextCardShowSession !== false,
                contextCardShowCost: typeof input.contextCardShowCost === 'boolean'
                    ? input.contextCardShowCost
                    : current.contextCardShowCost !== false,
                contextCardHistoryBars: typeof input.contextCardHistoryBars === 'number' && Number.isFinite(input.contextCardHistoryBars)
                    ? input.contextCardHistoryBars
                    : current.contextCardHistoryBars ?? 14,
                contextCardCollapsed: typeof input.contextCardCollapsed === 'boolean'
                    ? input.contextCardCollapsed
                    : current.contextCardCollapsed === true,
                contextCardHidden: typeof input.contextCardHidden === 'boolean'
                    ? input.contextCardHidden
                    : current.contextCardHidden === true,
                modelSelectorColumns: input.modelSelectorColumns !== undefined
                    ? (0, modelHealth_1.normalizeSelectorColumns)(input.modelSelectorColumns)
                    : current.modelSelectorColumns ?? 1,
                modelSelectorGridStyle: input.modelSelectorGridStyle !== undefined
                    ? (0, modelHealth_1.normalizeSelectorGridStyle)(input.modelSelectorGridStyle)
                    : current.modelSelectorGridStyle ?? 'clean',
                modelSelectorCellFill: input.modelSelectorCellFill !== undefined
                    ? (0, modelHealth_1.normalizeSelectorCellFill)(input.modelSelectorCellFill)
                    : current.modelSelectorCellFill ?? 'tinted',
                modelSelectorDensity: input.modelSelectorDensity !== undefined
                    ? (0, modelHealth_1.normalizeSelectorDensity)(input.modelSelectorDensity)
                    : current.modelSelectorDensity ?? 'normal',
                modelSelectorLongNames: input.modelSelectorLongNames !== undefined
                    ? (0, modelHealth_1.normalizeSelectorLongNames)(input.modelSelectorLongNames)
                    : current.modelSelectorLongNames ?? 'autofit',
            };
            (0, modelHealth_1.saveDisplaySettings)(next, dataDir);
            return { success: true, ...next };
        },
        'storage:get-model-defaults': () => ({
            timeoutMs: customRequest_1.DEFAULT_REQUEST_TIMEOUT_MS,
            idleTimeoutMs: customRequest_1.DEFAULT_IDLE_TIMEOUT_MS,
            maxRetries: customRequest_1.DEFAULT_MAX_RETRIES,
            compactionThresholdPercent: modelUtils_1.DEFAULT_COMPACTION_THRESHOLD_PERCENT,
            nativeCheckpointThresholdTokens: modelUtils_1.NATIVE_DEFAULT_CHECKPOINT_THRESHOLD,
            circuitBreaker: {
                enabled: circuitBreaker_1.DEFAULT_CIRCUIT_BREAKER_ENABLED,
                failureThreshold: circuitBreaker_1.DEFAULT_CIRCUIT_BREAKER_FAILURE_THRESHOLD,
                cooldownMs: circuitBreaker_1.DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
            },
        }),
    };
}
//# sourceMappingURL=modelActions.js.map