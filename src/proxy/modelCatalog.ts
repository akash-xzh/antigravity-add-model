import { createHash } from 'node:crypto';

import {
  cleanModelDisplayName,
  formatHealthDisplayName,
  isProviderNameEnabled,
  isStatusEmojiEnabled,
  type ModelHealthResult,
} from './modelHealth';

export interface CatalogIdentity {
  name: string;
  externalModelName?: string;
  displayName?: string;
  provider?: string;
  providerName?: string;
}
const slugPart = (value: string) =>
  value
    .replace(/^models\//, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
export function legacyModelSlug(model: CatalogIdentity): string {
  return 'custom-' + slugPart(model.externalModelName || model.name);
}
/** An always-available routing alias tied to the saved model, including its effort settings. */
export function localModelSlug(model: CatalogIdentity): string {
  return `custom-${slugPart(model.name)}-${createHash('sha256').update(model.name).digest('hex').slice(0, 12)}`;
}
export function catalogModelSlug(model: CatalogIdentity, models: CatalogIdentity[]): string {
  const legacy = legacyModelSlug(model);
  return models.filter((item) => legacyModelSlug(item) === legacy).length === 1 &&
    !models.some((item) => item.name !== model.name && localModelSlug(item) === legacy)
    ? legacy
    : localModelSlug(model);
}
export function matchesModelSlug(model: CatalogIdentity, value: string, models: CatalogIdentity[]): boolean {
  const id = value.replace(/^models\//, '');
  return id === localModelSlug(model) || id === catalogModelSlug(model, models);
}

const PROVIDER_DISPLAY_LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  nvidia: 'NVIDIA',
  'workers-ai': 'Cloudflare',
  'google-cloudcode': 'Google',
  deepseek: 'DeepSeek',
  groq: 'Groq',
  together: 'Together',
  fireworks: 'Fireworks',
  mistral: 'Mistral',
  xai: 'xAI',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
};

function resolveCatalogProviderLabel(model: CatalogIdentity): string {
  const customName = typeof model.providerName === 'string' ? model.providerName.trim() : '';
  if (customName) return customName;
  const prov = typeof model.provider === 'string' ? model.provider.trim() : '';
  if (!prov || prov === 'custom') return '';
  return PROVIDER_DISPLAY_LABELS[prov] || prov.charAt(0).toUpperCase() + prov.slice(1);
}

const EFFORT_SUFFIX_RE = /\s+(\((?:Minimal|Low|Medium|High|XHigh|Extra)\))$/i;

export function attachProviderToDisplayName(base: string, model: CatalogIdentity): string {
  const providerLabel = resolveCatalogProviderLabel(model);
  if (!providerLabel) return base;
  const escaped = providerLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`\\(${escaped}\\)`, 'i').test(base)) return base;
  const effortMatch = base.match(EFFORT_SUFFIX_RE);
  if (effortMatch) {
    const stem = base.slice(0, base.length - effortMatch[0].length);
    return `${stem} (${providerLabel}) ${effortMatch[1]}`;
  }
  return `${base} (${providerLabel})`;
}

export function fallbackModelDisplayName(model: CatalogIdentity): string {
  const display = typeof model.displayName === 'string' ? model.displayName.trim() : '';
  if (display) return display;
  const external = typeof model.externalModelName === 'string' ? model.externalModelName.trim() : '';
  if (external) return external;
  return String(model.name || '').replace(/^models\//, '').trim() || String(model.name || '');
}

/** The native IDE resolves sorted options by label, so display labels must also be unique. */
export function catalogDisplayNames(
  models: CatalogIdentity[],
  upstream: unknown = {},
  healthMap?: Map<string, ModelHealthResult>,
  recentModels?: string[] | Set<string>,
  showStatusEmoji?: boolean,
  showProviderName?: boolean,
): Map<string, string> {
  const used = new Set<string>();
  if (upstream && typeof upstream === 'object') {
    for (const key of ['models', 'availableModels', 'available_models']) {
      const collection = (upstream as Record<string, unknown>)[key];
      if (!collection || typeof collection !== 'object') continue;
      for (const entry of Object.values(collection)) {
        if (typeof entry?.displayName === 'string') {
          used.add(entry.displayName);
          const cleaned = cleanModelDisplayName(entry.displayName);
          if (cleaned) used.add(cleaned);
        }
      }
    }
  }
  const providerNameEnabled =
    showProviderName !== undefined
      ? showProviderName
      : typeof isProviderNameEnabled === 'function'
        ? isProviderNameEnabled()
        : false;
  const counts = new Map<string, number>();
  for (const model of models) {
    const raw = fallbackModelDisplayName(model);
    const cleaned = cleanModelDisplayName(raw) || raw;
    const base = providerNameEnabled ? attachProviderToDisplayName(cleaned, model) : cleaned;
    counts.set(base, (counts.get(base) || 0) + 1);
  }
  const emojiEnabled = showStatusEmoji !== undefined ? showStatusEmoji : isStatusEmojiEnabled();
  const labels = new Map<string, string>();
  const usedFinal = new Set<string>(used);
  for (const model of [...models].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const rawBase = fallbackModelDisplayName(model);
    const cleanedBase = cleanModelDisplayName(rawBase) || rawBase;
    const base = providerNameEnabled ? attachProviderToDisplayName(cleanedBase, model) : cleanedBase;
    let label = base;
    if ((counts.get(base) || 0) > 1 || used.has(label)) label = `${base} (${model.name.replace(/^models\//, '')})`;
    let suffix = 2;
    while (used.has(label)) label = `${base} (${model.name.replace(/^models\//, '')} #${suffix++})`;
    used.add(label);
    const isRecent = recentModels
      ? Array.isArray(recentModels)
        ? recentModels.includes(model.name)
        : recentModels.has(model.name)
      : false;
    let finalLabel = healthMap
      ? formatHealthDisplayName(label, healthMap.get(model.name), isRecent, emojiEnabled)
      : isRecent && emojiEnabled
        ? `⭐ ${label}`
        : label;
    while (usedFinal.has(finalLabel)) {
      const disambiguated = `${base} (${model.name.replace(/^models\//, '')} #${suffix++})`;
      used.add(disambiguated);
      finalLabel = healthMap
        ? formatHealthDisplayName(disambiguated, healthMap.get(model.name), isRecent, emojiEnabled)
        : isRecent && emojiEnabled
          ? `⭐ ${disambiguated}`
          : disambiguated;
    }
    usedFinal.add(finalLabel);
    labels.set(model.name, finalLabel);
  }
  return labels;
}

export interface CatalogEntry {
  slug: string;
  mapEntry: Record<string, unknown>;
  listEntry: Record<string, unknown>;
}

export type NativeModelRole = 'orchestrator' | 'executor';

export interface OrchestratorRoleIds {
  orchestrators: string[];
  executors: string[];
}

/**
 * Append opted-in custom catalog IDs to the `orchestrator-model-roles` flag in a
 * Cloud Code `ListExperimentsResponse` without touching any other flag or order.
 */
export function mergeOrchestratorModelRoles(
  upstream: unknown,
  roles: OrchestratorRoleIds,
): { changed: boolean; payload: unknown } {
  if (!roles.orchestrators.length && !roles.executors.length) return { changed: false, payload: upstream };
  if (!upstream || typeof upstream !== 'object' || Array.isArray(upstream)) {
    return { changed: false, payload: upstream };
  }
  const root = upstream as Record<string, unknown>;
  if (!Array.isArray(root.flags)) return { changed: false, payload: upstream };

  const flagIndex = root.flags.findIndex(
    (entry) =>
      Boolean(entry) &&
      typeof entry === 'object' &&
      !Array.isArray(entry) &&
      (entry as Record<string, unknown>).name === 'orchestrator-model-roles',
  );
  if (flagIndex < 0) return { changed: false, payload: upstream };

  const flag = root.flags[flagIndex] as Record<string, unknown>;
  const valueKey =
    typeof flag.stringValue === 'string'
      ? 'stringValue'
      : typeof flag.string_value === 'string'
        ? 'string_value'
        : null;
  if (!valueKey) return { changed: false, payload: upstream };

  let decoded: unknown;
  try {
    decoded = JSON.parse(flag[valueKey] as string);
  } catch {
    return { changed: false, payload: upstream };
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    return { changed: false, payload: upstream };
  }
  const roleMap = decoded as Record<string, unknown>;
  if (!Array.isArray(roleMap.orchestrators) || !Array.isArray(roleMap.executors)) {
    return { changed: false, payload: upstream };
  }

  const appendUnique = (existing: unknown[], additions: string[]) => {
    const seen = new Set(existing);
    const next = [...existing];
    let added = false;
    for (const id of additions) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      next.push(id);
      added = true;
    }
    return { next, added };
  };

  const orchestrators = appendUnique(roleMap.orchestrators, roles.orchestrators);
  const executors = appendUnique(roleMap.executors, roles.executors);
  if (!orchestrators.added && !executors.added) return { changed: false, payload: upstream };

  const updatedFlag = {
    ...flag,
    [valueKey]: JSON.stringify({
      ...roleMap,
      orchestrators: orchestrators.next,
      executors: executors.next,
    }),
  };
  return {
    changed: true,
    payload: {
      ...root,
      flags: root.flags.map((entry, index) => (index === flagIndex ? updatedFlag : entry)),
    },
  };
}

/** Preserve native metadata while advertising only configured custom models in every response shape. */
export function mergeCloudCodeCatalog(upstream: unknown, entries: CatalogEntry[]): Record<string, unknown> {
  const result: Record<string, unknown> =
    upstream && typeof upstream === 'object' && !Array.isArray(upstream)
      ? { ...(upstream as Record<string, unknown>) }
      : {};
  let merged = false;
  for (const key of ['models', 'availableModels', 'available_models']) {
    const value = result[key];
    if (Array.isArray(value)) {
      const customNames = new Set(entries.map((entry) => entry.listEntry.name));
      result[key] = [
        ...entries.map((entry) => ({ ...entry.listEntry })),
        ...value.filter((item) => !customNames.has(item?.name)),
      ];
      merged = true;
    } else if (value && typeof value === 'object') {
      result[key] = {
        ...(value as Record<string, unknown>),
        ...Object.fromEntries(entries.map((entry) => [entry.slug, { ...entry.mapEntry }])),
      };
      merged = true;
    }
  }
  if (!merged) result.models = Object.fromEntries(entries.map((entry) => [entry.slug, { ...entry.mapEntry }]));
  if (!entries.length) return result;

  const ids = [...new Set(entries.map((entry) => entry.slug))];
  const sorts = Array.isArray(result.agentModelSorts) ? result.agentModelSorts : [];
  let attached = false;
  result.agentModelSorts = sorts.map((sort) => {
    if (!sort || typeof sort !== 'object' || !Array.isArray(sort.groups)) return sort;
    return {
      ...sort,
      groups: sort.groups.map((group: unknown) => {
        if (!group || typeof group !== 'object') return group;
        const original = group as Record<string, unknown>;
        if (!Array.isArray(original.modelIds)) return group;
        attached = true;
        return { ...original, modelIds: [...new Set([...original.modelIds, ...ids])] };
      }),
    };
  });
  if (!attached)
    (result.agentModelSorts as unknown[]).push({ displayName: 'Custom models', groups: [{ modelIds: ids }] });
  return result;
}
