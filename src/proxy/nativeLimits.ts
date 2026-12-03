/**
 * Context limits for Antigravity's own models, captured from the catalog the language server
 * serves. Official models never appear in custom_models.json, so their limit cannot be inferred
 * from the user's configuration. Cached on disk because the catalog only loads when the picker opens.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

const MAX_ENTRIES = 400;
const limits = new Map<string, number>();
let configured = '';
let dirty = false;

const key = (value: string) =>
  value.trim().toLowerCase().replace(/^models\//, '').replace(/[^a-z0-9]/g, '');
const valid = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function flush(): void {
  if (!dirty || !configured) return;
  while (limits.size > MAX_ENTRIES) limits.delete(limits.keys().next().value!);
  try {
    fs.writeFileSync(configured, JSON.stringify(Object.fromEntries(limits)));
    dirty = false;
  } catch {
    // A read-only profile keeps the limits in memory for this session.
  }
}

export function configureNativeLimits(filename: string): void {
  if (filename === configured) return;
  configured = filename;
  try {
    const parsed = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      for (const [id, value] of Object.entries(parsed)) if (valid(value)) limits.set(id, value);
  } catch {
    // No catalog captured yet; the next GetAvailableModels response fills it.
  }
  // A catalog captured before configure() may still be pending on disk.
  flush();
}

/** Merge `models[slug].maxTokens` from the upstream (official) catalog. */
export function recordNativeLimits(catalog: unknown): void {
  const models = catalog && typeof catalog === 'object' ? (catalog as { models?: unknown }).models : undefined;
  if (!models || typeof models !== 'object' || Array.isArray(models)) return;
  for (const [slug, raw] of Object.entries(models as Record<string, unknown>)) {
    const entry = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined;
    if (!valid(entry?.maxTokens)) continue;
    const max = entry!.maxTokens as number;
    for (const value of [slug, typeof entry?.displayName === 'string' ? entry.displayName : '']) {
      const id = key(value);
      if (id && limits.get(id) !== max) {
        limits.delete(id);
        limits.set(id, max);
        dirty = true;
      }
    }
  }
  if (dirty) flush();
}

const EFFORT_SUFFIX_RE =
  /(?:\s*\(\s*(?:minimal|low|medium|high|extra\s*high|xhigh|extra|max)\s*\)|\s+(?:minimal|low|medium|high|extra\s*high|xhigh|extra|max))\s*$/i;
const CONCAT_EFFORT_KEY_RE = /(?:extrahigh|xhigh|minimal|medium|low|high|extra|max)$/;

/** Exact model, name or slug; parenthesized or bare effort suffixes (e.g. "Extra High", "(Medium)", "XHigh") are normalized/ignored. */
export function findNativeLimit(name: unknown): number | undefined {
  if (typeof name !== 'string') return undefined;
  const cleaned = name.replace(/^[🟢🔴⚪🟡⭐\s•·|-]+(?:\[[^\]]+\]\s*)?[•·|-]?\s*/u, '').trim();
  const id = key(cleaned);
  if (!id) return undefined;
  const direct = limits.get(id);
  if (direct) return direct;
  // Antigravity's model-selector-trigger renders `xhigh` as "Extra High" (or concatenated "ExtraHigh"),
  // while catalog slugs store `xhigh`.
  if (id.endsWith('extrahigh')) {
    const asXHigh = limits.get(id.slice(0, -'extrahigh'.length) + 'xhigh');
    if (asXHigh) return asXHigh;
  }
  const stripped = cleaned.replace(EFFORT_SUFFIX_RE, '').trim();
  const bare = key(stripped);
  if (bare && bare !== id) {
    const bareHit = limits.get(bare);
    if (bareHit) return bareHit;
  }
  const concatBare = id.replace(CONCAT_EFFORT_KEY_RE, '');
  if (concatBare && concatBare !== id) {
    const concatHit = limits.get(concatBare);
    if (concatHit) return concatHit;
  }
  return undefined;
}

export function nativeLimitsPath(dataDirectory: string): string {
  return path.join(dataDirectory, 'native_model_limits.json');
}

/** Test seam: drops every captured catalog limit. */
export function resetNativeLimits(): void {
  limits.clear();
  configured = '';
  dirty = false;
}