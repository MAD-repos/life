// Live OpenRouter catalog discovery & ZDR host selection: public GETs to openrouter.ai (no API key, no user data),
// cached in memory for 1 hour via `clock()`. Never throws or blocks offline: Flash falls back to vetted static hosts.
import { clock, HOUR } from "../../core/clock";
import type { OpenRouterSpeed } from "../../core/settings";
import { OPENROUTER_MODEL_PATTERN } from "../../core/settings";

export const DEFAULT_OPENROUTER_MODEL = "deepseek/deepseek-v4.1-flash-1214";
export const STATIC_FLASH_CHEAP_HOSTS = ["deepinfra/fp8", "morph/fp8"] as const;
export const STATIC_FLASH_FAST_HOSTS = [
  "modal/fast",
  "fireworks/ultrafast",
  "deepinfra/fp8",
  "morph/fp8",
] as const;

const CATALOG_TTL_MS = HOUR;
const FETCH_TIMEOUT_MS = 5000;
const MIN_CONTEXT_TOKENS = 1_048_576;
const MIN_OUTPUT_TOKENS = 131_072;
const MAX_HOSTS_PER_TIER = 3;
const MAX_MODEL_CHOICES = 5;
const MILLION = 1_000_000;

/** Strict host-tag validator: rejects routing separators (`@`, `=`, `,`, `:`, whitespace). */
const VALID_HOST = /^[a-z0-9][a-z0-9._/-]*$/i;
const FAST_TAG = /(?:^|\/)(?:fast|ultrafast)(?:$|\/)/i;
const FLASH_MODEL = /deepseek-(?:v4(?:\.\d+)?-)?flash/i;
const PRO_MODEL = /deepseek-(?:v4(?:\.\d+)?-)?pro/i;
const SNAPSHOT_SUFFIX = /-(\d{4})$/;

export interface OpenRouterModelEntry {
  contextLength: number;
  created: number;
  id: string;
  inputPerM: number;
  name: string;
  outputPerM: number;
}

export interface OpenRouterEndpointEntry {
  cacheReadPerM: number;
  contextLength: number;
  inputPerM: number;
  isFast: boolean;
  isFp8: boolean;
  isZdr: boolean;
  maxOutputTokens: number | null;
  outputPerM: number;
  tag: string;
}

export interface OpenRouterCatalogSnapshot {
  endpointsByModel: Map<string, OpenRouterEndpointEntry[]>;
  fetchedAt: number;
  models: OpenRouterModelEntry[];
  zdrByModel: Map<string, Set<string>>;
}

export interface ResolvedOpenRouterHosts {
  concreteModel: string;
  hosts: string[];
  inputPerM?: number;
  isStaticFallback: boolean;
  outputPerM?: number;
}

type FetchLike = (
  input: string,
  init?: RequestInit
) => Promise<{ json(): Promise<unknown>; ok: boolean }>;

interface RawModel {
  architecture?: { input_modalities?: string[] };
  context_length?: number;
  created?: number;
  id?: string;
  name?: string;
  pricing?: { completion?: string; prompt?: string };
  supported_parameters?: string[];
}

interface RawEndpoint {
  context_length?: number;
  max_completion_tokens?: number | null;
  pricing?: {
    completion?: string;
    input_cache_read?: string;
    prompt?: string;
  };
  quantization?: string | null;
  service_tier?: string | null;
  status?: number;
  supported_parameters?: string[];
  tag?: string;
}

interface RawZdr {
  model_id?: string;
  tag?: string;
}

let cachedCatalog: OpenRouterCatalogSnapshot | undefined;

/** Clear the in-memory catalog cache (tests). */
export function clearOpenRouterCatalogCache() {
  cachedCatalog = undefined;
}

/** Whether `model` belongs to the DeepSeek Flash family (compatible with vetted static Flash hosts). */
export const isFlashModel = (model: string) => FLASH_MODEL.test(model);

/** Blended price per 1M tokens (3:1 input:output typical for memory and agent turns). */
const blendedPerM = (e: { inputPerM: number; outputPerM: number }) =>
  (3 * e.inputPerM + e.outputPerM) / 4;

const toPerM = (raw: string | undefined) => {
  const n = Number(raw ?? 0);
  return Number.isFinite(n) && n >= 0 ? n * MILLION : 0;
};

/** Resolve an auto-latest alias (`~deepseek/deepseek-{flash,pro}-latest`) to its concrete target model in `models`. */
export function concreteModelOf(
  model: string,
  models: readonly OpenRouterModelEntry[]
): string {
  if (!model.startsWith("~")) {
    return model;
  }
  const wantPro = PRO_MODEL.test(model);
  const candidates = models
    .filter(
      (m) =>
        !m.id.startsWith("~") &&
        (wantPro ? PRO_MODEL.test(m.id) : FLASH_MODEL.test(m.id))
    )
    .toSorted((a, b) => b.created - a.created);
  return candidates[0]?.id ?? (wantPro ? model : DEFAULT_OPENROUTER_MODEL);
}

/** Compact, unique pill label for an OpenRouter DeepSeek model slug. */
export function shortModelLabelOf(model: string): string {
  if (model === DEFAULT_OPENROUTER_MODEL) {
    return "Flash 1214 (default)";
  }
  if (model === "~deepseek/deepseek-flash-latest") {
    return "Auto-latest Flash";
  }
  if (model === "~deepseek/deepseek-pro-latest") {
    return "Auto-latest Pro";
  }
  const snap = SNAPSHOT_SUFFIX.exec(model)?.[1];
  if (FLASH_MODEL.test(model)) {
    return snap ? `Flash ${snap}` : model.replace("deepseek/deepseek-", "");
  }
  if (PRO_MODEL.test(model)) {
    return snap ? `Pro ${snap}` : model.replace("deepseek/deepseek-", "");
  }
  return model.replace(/^~?deepseek\//, "");
}

/** Privacy: public catalog GET to openrouter.ai (no API key, no user data); off unless engine is openrouter (SECURITY.md, "What leaves the Mac"). */
async function fetchJson(
  url: string,
  fetcher: FetchLike = fetch
): Promise<unknown> {
  const res = await fetcher(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${String(res.ok)}`);
  }
  return await res.json();
}

function parseEligibleModels(
  rawModels: readonly RawModel[],
  zdrByModel: Map<string, Set<string>>
): OpenRouterModelEntry[] {
  const concrete: OpenRouterModelEntry[] = [];
  const aliases: OpenRouterModelEntry[] = [];
  for (const m of rawModels) {
    const id = m.id;
    if (!(id && OPENROUTER_MODEL_PATTERN.test(id))) {
      continue;
    }
    const ctx = m.context_length ?? 0;
    const mods = m.architecture?.input_modalities ?? [];
    const params = m.supported_parameters ?? [];
    if (
      ctx < MIN_CONTEXT_TOKENS ||
      !mods.includes("text") ||
      !mods.includes("image") ||
      !params.includes("reasoning")
    ) {
      continue;
    }
    const entry: OpenRouterModelEntry = {
      contextLength: ctx,
      created: m.created ?? 0,
      id,
      inputPerM: toPerM(m.pricing?.prompt),
      name: m.name ?? id,
      outputPerM: toPerM(m.pricing?.completion),
    };
    if (id.startsWith("~")) {
      aliases.push(entry);
    } else if ((zdrByModel.get(id)?.size ?? 0) > 0) {
      concrete.push(entry);
    }
  }
  concrete.sort((a, b) => b.created - a.created);
  // Keep only aliases whose concrete target has ZDR endpoints.
  const validAliases = aliases.filter((a) => {
    const target = concreteModelOf(a.id, concrete);
    return (zdrByModel.get(target)?.size ?? 0) > 0;
  });
  return [...concrete, ...validAliases];
}

function parseEndpoints(
  rawEndpoints: readonly RawEndpoint[],
  zdrTags: Set<string>
): OpenRouterEndpointEntry[] {
  const out: OpenRouterEndpointEntry[] = [];
  for (const ep of rawEndpoints) {
    const tag = ep.tag;
    if (!(tag && VALID_HOST.test(tag))) {
      continue;
    }
    if (ep.status !== undefined && ep.status !== 0) {
      continue;
    }
    const ctx = ep.context_length ?? 0;
    const maxOut = ep.max_completion_tokens ?? null;
    const params = ep.supported_parameters ?? [];
    if (
      !zdrTags.has(tag) ||
      ctx < MIN_CONTEXT_TOKENS ||
      (maxOut !== null && maxOut < MIN_OUTPUT_TOKENS) ||
      !params.includes("reasoning")
    ) {
      continue;
    }
    out.push({
      cacheReadPerM: toPerM(ep.pricing?.input_cache_read),
      contextLength: ctx,
      inputPerM: toPerM(ep.pricing?.prompt),
      isFast: FAST_TAG.test(tag) || ep.service_tier === "priority",
      isFp8: ep.quantization?.toLowerCase() === "fp8",
      isZdr: true,
      maxOutputTokens: maxOut,
      outputPerM: toPerM(ep.pricing?.completion),
      tag,
    });
  }
  return out;
}

/** Read the cached OpenRouter catalog snapshot if fresh (synchronous, never hits network). */
export function cachedOpenRouterCatalog():
  | OpenRouterCatalogSnapshot
  | undefined {
  if (!cachedCatalog) {
    return undefined;
  }
  if (clock().getTime() - cachedCatalog.fetchedAt > CATALOG_TTL_MS) {
    return undefined;
  }
  return cachedCatalog;
}

/** Fetch (or return cached) OpenRouter models + ZDR map; returns undefined offline, never throws. */
export async function readOpenRouterCatalog(
  fetcher: FetchLike = fetch
): Promise<OpenRouterCatalogSnapshot | undefined> {
  const fresh = cachedOpenRouterCatalog();
  if (fresh) {
    return fresh;
  }
  try {
    const [modelsPayload, zdrPayload] = (await Promise.all([
      fetchJson("https://openrouter.ai/api/v1/models", fetcher),
      fetchJson("https://openrouter.ai/api/v1/endpoints/zdr", fetcher),
    ])) as [{ data?: RawModel[] }, { data?: RawZdr[] }];
    const zdrByModel = new Map<string, Set<string>>();
    for (const row of zdrPayload.data ?? []) {
      if (!(row.model_id && row.tag && VALID_HOST.test(row.tag))) {
        continue;
      }
      const set = zdrByModel.get(row.model_id) ?? new Set<string>();
      set.add(row.tag);
      zdrByModel.set(row.model_id, set);
    }
    const models = parseEligibleModels(modelsPayload.data ?? [], zdrByModel);
    const snapshot: OpenRouterCatalogSnapshot = {
      endpointsByModel: new Map(),
      fetchedAt: clock().getTime(),
      models,
      zdrByModel,
    };
    cachedCatalog = snapshot;
    return snapshot;
  } catch {
    return undefined;
  }
}

/** Ensure endpoints for `model` (after alias resolution) are loaded into `catalog`. */
export async function ensureModelEndpoints(
  model: string,
  catalog: OpenRouterCatalogSnapshot,
  fetcher: FetchLike = fetch
): Promise<OpenRouterEndpointEntry[] | undefined> {
  const concrete = concreteModelOf(model, catalog.models);
  const existing = catalog.endpointsByModel.get(concrete);
  if (existing) {
    return existing;
  }
  const zdrTags = catalog.zdrByModel.get(concrete);
  if (!zdrTags || zdrTags.size === 0) {
    return undefined;
  }
  try {
    const payload = (await fetchJson(
      `https://openrouter.ai/api/v1/models/${concrete}/endpoints`,
      fetcher
    )) as { data?: { endpoints?: RawEndpoint[] } };
    const parsed = parseEndpoints(payload.data?.endpoints ?? [], zdrTags);
    catalog.endpointsByModel.set(concrete, parsed);
    return parsed;
  } catch {
    return undefined;
  }
}

/** Pure host selection from already-loaded endpoints for `model` and `speed`. */
export function selectHostsFromEndpoints(
  endpoints: readonly OpenRouterEndpointEntry[],
  speed: OpenRouterSpeed,
  preferFast = false
): { hosts: string[]; primary?: OpenRouterEndpointEntry } | undefined {
  if (endpoints.length === 0) {
    return undefined;
  }
  const byPrice = (a: OpenRouterEndpointEntry, b: OpenRouterEndpointEntry) =>
    blendedPerM(a) - blendedPerM(b);
  const fp8 = endpoints.filter((e) => e.isFp8).toSorted(byPrice);
  const all = endpoints.toSorted(byPrice);
  const balanced = (fp8.length > 0 ? fp8 : all).slice(0, MAX_HOSTS_PER_TIER);
  const cheapest = all.slice(0, MAX_HOSTS_PER_TIER);
  const fastOnly = endpoints
    .filter((e) => e.isFast)
    .toSorted(byPrice)
    .slice(0, MAX_HOSTS_PER_TIER);

  let picked: OpenRouterEndpointEntry[];
  if (preferFast || speed === "fastest") {
    const seen = new Set<string>();
    picked = [...fastOnly, ...balanced].filter((e) => {
      if (seen.has(e.tag)) {
        return false;
      }
      seen.add(e.tag);
      return true;
    });
  } else if (speed === "cheapest") {
    picked = cheapest;
  } else {
    picked = balanced;
  }
  return picked.length > 0
    ? { hosts: picked.map((e) => e.tag), primary: picked[0] }
    : undefined;
}

/**
 * Synchronously resolve ZDR hosts from the cached catalog if warm; offline/cold falls back to static vetted hosts
 * ONLY for Flash models (never sends incompatible Flash hosts for a non-Flash model like Pro).
 */
export function resolveOpenRouterHostsSync(
  model: string,
  speed: OpenRouterSpeed,
  preferFast = false,
  catalog: OpenRouterCatalogSnapshot | undefined = cachedOpenRouterCatalog()
): ResolvedOpenRouterHosts | undefined {
  if (catalog) {
    const concrete = concreteModelOf(model, catalog.models);
    const endpoints = catalog.endpointsByModel.get(concrete);
    const picked = endpoints
      ? selectHostsFromEndpoints(endpoints, speed, preferFast)
      : undefined;
    if (picked) {
      return {
        concreteModel: concrete,
        hosts: picked.hosts,
        inputPerM: picked.primary?.inputPerM,
        isStaticFallback: false,
        outputPerM: picked.primary?.outputPerM,
      };
    }
  }
  if (isFlashModel(model)) {
    return {
      concreteModel: model,
      hosts: [
        ...(preferFast || speed === "fastest"
          ? STATIC_FLASH_FAST_HOSTS
          : STATIC_FLASH_CHEAP_HOSTS),
      ],
      isStaticFallback: true,
    };
  }
  return undefined;
}

/** Asynchronously resolve ZDR hosts (warming the 1h catalog cache if cold). */
export async function resolveOpenRouterHostsAsync(
  model: string,
  speed: OpenRouterSpeed,
  preferFast = false,
  fetcher: FetchLike = fetch
): Promise<ResolvedOpenRouterHosts | undefined> {
  const catalog = await readOpenRouterCatalog(fetcher);
  if (catalog) {
    await ensureModelEndpoints(model, catalog, fetcher);
  }
  return resolveOpenRouterHostsSync(model, speed, preferFast, catalog);
}

const fmtUsd = (n: number) =>
  n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`;

/** Build live `choices` and `caption` overlays for `openrouter.model` and `openrouter.speed` in Settings → AI. */
export function openRouterSettingOverlay(
  currentModel: string | null,
  currentSpeed: OpenRouterSpeed,
  catalog: OpenRouterCatalogSnapshot | undefined
): {
  modelCaption: string;
  modelChoices: { label: string; value: string | null }[];
  speedCaption: string;
} {
  const activeModel = currentModel ?? DEFAULT_OPENROUTER_MODEL;
  const defaultLabel = shortModelLabelOf(DEFAULT_OPENROUTER_MODEL);
  const choices: { label: string; value: string | null }[] = [
    { label: defaultLabel, value: null },
  ];
  const seenValues = new Set<string | null>([null, DEFAULT_OPENROUTER_MODEL]);
  const seenLabels = new Set<string>([defaultLabel]);

  const addChoice = (id: string) => {
    if (seenValues.has(id) || choices.length >= MAX_MODEL_CHOICES) {
      return;
    }
    const base = shortModelLabelOf(id);
    const label = seenLabels.has(base) ? id : base;
    seenValues.add(id);
    seenLabels.add(label);
    choices.push({ label, value: id });
  };

  if (catalog) {
    // Prefer auto-latest Flash second, then newest Flash/Pro checkpoints.
    if (
      catalog.models.some((m) => m.id === "~deepseek/deepseek-flash-latest")
    ) {
      addChoice("~deepseek/deepseek-flash-latest");
    }
    for (const m of catalog.models) {
      addChoice(m.id);
    }
  } else {
    addChoice("~deepseek/deepseek-flash-latest");
  }

  // Always preserve the saved model even when offline or outside the top 5 so the UI never drops selection.
  if (currentModel && !seenValues.has(currentModel)) {
    const base = shortModelLabelOf(currentModel);
    const label = seenLabels.has(base) ? currentModel : base;
    choices.push({ label, value: currentModel });
  }

  const resolved = resolveOpenRouterHostsSync(
    activeModel,
    currentSpeed,
    false,
    catalog
  );
  const hostLine = resolved
    ? `${resolved.hosts.slice(0, 2).join(", ")}${
        resolved.inputPerM !== undefined && resolved.outputPerM !== undefined
          ? ` · ${fmtUsd(resolved.inputPerM)} in / ${fmtUsd(resolved.outputPerM)} out per 1M`
          : ""
      }`
    : "Resolves ZDR hosts automatically when online";

  const fastResolved = resolveOpenRouterHostsSync(
    activeModel,
    currentSpeed,
    true,
    catalog
  );
  const speedCaption = resolved
    ? `Memory: ${hostLine}${
        fastResolved && fastResolved.hosts[0] !== resolved.hosts[0]
          ? ` · Interactive: ${fastResolved.hosts[0]}`
          : ""
      }`
    : hostLine;

  return {
    modelCaption: hostLine,
    modelChoices: choices,
    speedCaption,
  };
}
