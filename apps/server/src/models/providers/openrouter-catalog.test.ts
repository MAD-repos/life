import { afterEach, expect, spyOn, test } from "bun:test";
import { OPENROUTER_MODEL_PATTERN } from "../../core/settings";
import { llmFor, llmSpec, providerOf } from "../llm";
import {
  OPENROUTER_MODELS,
  openRouterRouteFor,
  piRouteOf,
  resolvePiRouteOf,
} from "./api-engines";
import {
  clearOpenRouterCatalogCache,
  DEFAULT_OPENROUTER_MODEL,
  ensureModelEndpoints,
  openRouterSettingOverlay,
  readOpenRouterCatalog,
  resolveOpenRouterHostsAsync,
  resolveOpenRouterHostsSync,
} from "./openrouter-catalog";

afterEach(() => {
  clearOpenRouterCatalogCache();
});

const SAMPLE_MODELS = {
  data: [
    {
      architecture: { input_modalities: ["text", "image"] },
      context_length: 1_048_576,
      created: 1_797_250_980,
      id: "deepseek/deepseek-v4.1-flash-1214",
      name: "DeepSeek: DeepSeek V4.1 Flash 1214",
      pricing: { completion: "0.0000002", prompt: "0.000000018" },
      supported_parameters: ["reasoning", "tools"],
    },
    {
      architecture: { input_modalities: ["text", "image"] },
      context_length: 1_048_576,
      created: 1_792_225_624,
      id: "deepseek/deepseek-v4.1-flash-1017",
      name: "DeepSeek: DeepSeek V4.1 Flash 1017",
      pricing: { completion: "0.0000005", prompt: "0.000000036" },
      supported_parameters: ["reasoning", "tools"],
    },
    {
      architecture: { input_modalities: ["text", "image"] },
      context_length: 1_048_576,
      created: 1_789_399_150,
      id: "~deepseek/deepseek-flash-latest",
      name: "DeepSeek: DeepSeek Flash Latest",
      pricing: { completion: "0.0000002", prompt: "0.000000018" },
      supported_parameters: ["reasoning", "tools"],
    },
    {
      architecture: { input_modalities: ["text", "image"] },
      context_length: 1_048_576,
      created: 1_786_549_364,
      id: "deepseek/deepseek-v4-pro-0813",
      name: "DeepSeek: DeepSeek V4 Pro 0813",
      pricing: { completion: "0.000002", prompt: "0.00000055" },
      supported_parameters: ["reasoning", "tools"],
    },
    // Filtered out: 512k context (below 1M invariant)
    {
      architecture: { input_modalities: ["text", "image"] },
      context_length: 524_288,
      created: 1_797_000_000,
      id: "deepseek/deepseek-v4-flash-0731",
      name: "Small ctx",
      pricing: { completion: "0.0000002", prompt: "0.00000002" },
      supported_parameters: ["reasoning"],
    },
    // Filtered out: text-only (no image)
    {
      architecture: { input_modalities: ["text"] },
      context_length: 1_048_576,
      created: 1_797_000_000,
      id: "deepseek/deepseek-v4.1-flash",
      name: "No image",
      pricing: { completion: "0.0000002", prompt: "0.00000002" },
      supported_parameters: ["reasoning"],
    },
  ],
};

const SAMPLE_ZDR = {
  data: [
    { model_id: "deepseek/deepseek-v4.1-flash-1214", tag: "inferact-vllm" },
    { model_id: "deepseek/deepseek-v4.1-flash-1214", tag: "deepinfra/fp8" },
    { model_id: "deepseek/deepseek-v4.1-flash-1214", tag: "morph/fp8" },
    { model_id: "deepseek/deepseek-v4.1-flash-1214", tag: "modal/fast" },
    { model_id: "deepseek/deepseek-v4.1-flash-1214", tag: "bad@host=evil" },
    { model_id: "deepseek/deepseek-v4.1-flash-1017", tag: "deepinfra/fp8" },
    { model_id: "deepseek/deepseek-v4-pro-0813", tag: "relace/pro" },
  ],
};

const SAMPLE_ENDPOINTS: Record<string, unknown> = {
  "deepseek/deepseek-v4.1-flash-1214": {
    data: {
      endpoints: [
        {
          context_length: 1_048_576,
          max_completion_tokens: 393_216,
          pricing: { completion: "0.0000002", prompt: "0.000000018" },
          quantization: "unknown",
          status: 0,
          supported_parameters: ["reasoning"],
          tag: "inferact-vllm",
        },
        {
          context_length: 1_048_576,
          max_completion_tokens: 393_216,
          pricing: { completion: "0.000000294", prompt: "0.000000098" },
          quantization: "fp8",
          status: 0,
          supported_parameters: ["reasoning"],
          tag: "deepinfra/fp8",
        },
        {
          context_length: 1_048_576,
          max_completion_tokens: 1_048_576,
          pricing: { completion: "0.0000004", prompt: "0.0000001" },
          quantization: "fp8",
          status: 0,
          supported_parameters: ["reasoning"],
          tag: "morph/fp8",
        },
        {
          context_length: 1_048_576,
          max_completion_tokens: 393_216,
          pricing: { completion: "0.000001", prompt: "0.00000025" },
          quantization: "unknown",
          service_tier: "priority",
          status: 0,
          supported_parameters: ["reasoning"],
          tag: "modal/fast",
        },
        // Rejected: output cap too small
        {
          context_length: 1_048_576,
          max_completion_tokens: 32_768,
          pricing: { completion: "0.00000001", prompt: "0.00000001" },
          quantization: "fp8",
          status: 0,
          supported_parameters: ["reasoning"],
          tag: "tiny-out/fp8",
        },
        // Rejected: non-ZDR
        {
          context_length: 1_048_576,
          max_completion_tokens: 393_216,
          pricing: { completion: "0.0000001", prompt: "0.00000001" },
          quantization: "fp8",
          status: 0,
          supported_parameters: ["reasoning"],
          tag: "non-zdr/fp8",
        },
      ],
    },
  },
  "deepseek/deepseek-v4-pro-0813": {
    data: {
      endpoints: [
        {
          context_length: 1_048_576,
          max_completion_tokens: 262_144,
          pricing: { completion: "0.000002", prompt: "0.00000055" },
          quantization: "fp8",
          status: 0,
          supported_parameters: ["reasoning"],
          tag: "relace/pro",
        },
      ],
    },
  },
};

function mockFetcher(url: string) {
  if (url.endsWith("/api/v1/models")) {
    return Promise.resolve({
      json: () => Promise.resolve(SAMPLE_MODELS),
      ok: true,
    });
  }
  if (url.endsWith("/api/v1/endpoints/zdr")) {
    return Promise.resolve({
      json: () => Promise.resolve(SAMPLE_ZDR),
      ok: true,
    });
  }
  for (const [slug, payload] of Object.entries(SAMPLE_ENDPOINTS)) {
    if (url.endsWith(`/api/v1/models/${slug}/endpoints`)) {
      return Promise.resolve({
        json: () => Promise.resolve(payload),
        ok: true,
      });
    }
  }
  return Promise.resolve({ json: () => Promise.resolve({}), ok: false });
}

test("OPENROUTER_MODEL_PATTERN rejects routing injection and accepts valid DeepSeek slugs", () => {
  expect(
    OPENROUTER_MODEL_PATTERN.test("deepseek/deepseek-v4.1-flash-1214")
  ).toBe(true);
  expect(OPENROUTER_MODEL_PATTERN.test("~deepseek/deepseek-flash-latest")).toBe(
    true
  );
  expect(OPENROUTER_MODEL_PATTERN.test("deepseek/deepseek-v4-pro-0813")).toBe(
    true
  );
  // Route injection must be rejected
  expect(
    OPENROUTER_MODEL_PATTERN.test("allmodels:deepseek/deepseek-v4.1-flash-1214")
  ).toBe(false);
  expect(
    OPENROUTER_MODEL_PATTERN.test("deepseek/deepseek-v4.1-flash-1214@evil")
  ).toBe(false);
  expect(
    OPENROUTER_MODEL_PATTERN.test("deepseek/deepseek-v4.1-flash-1214=high")
  ).toBe(false);
  expect(OPENROUTER_MODEL_PATTERN.test("openai/gpt-5")).toBe(false);
});

test("catalog filters to 1M ZDR image+reasoning models, resolves aliases, and ranks balanced/cheapest/fastest hosts", async () => {
  const catalog = await readOpenRouterCatalog(mockFetcher);
  expect(catalog).toBeDefined();
  expect(catalog?.models.map((m) => m.id)).toEqual([
    "deepseek/deepseek-v4.1-flash-1214",
    "deepseek/deepseek-v4.1-flash-1017",
    "deepseek/deepseek-v4-pro-0813",
    "~deepseek/deepseek-flash-latest",
  ]);
  // Malformed host tag rejected from ZDR set
  expect(
    catalog?.zdrByModel
      .get("deepseek/deepseek-v4.1-flash-1214")
      ?.has("bad@host=evil")
  ).toBe(false);

  // Alias resolves to newest concrete Flash slug before loading endpoints
  const eps = await ensureModelEndpoints(
    "~deepseek/deepseek-flash-latest",
    catalog!,
    mockFetcher
  );
  expect(eps?.map((e) => e.tag)).toEqual([
    "inferact-vllm",
    "deepinfra/fp8",
    "morph/fp8",
    "modal/fast",
  ]);

  const balanced = resolveOpenRouterHostsSync(
    "~deepseek/deepseek-flash-latest",
    "balanced",
    false,
    catalog
  );
  expect(balanced?.hosts).toEqual(["deepinfra/fp8", "morph/fp8"]);
  expect(balanced?.isStaticFallback).toBe(false);

  const cheapest = resolveOpenRouterHostsSync(
    "~deepseek/deepseek-flash-latest",
    "cheapest",
    false,
    catalog
  );
  expect(cheapest?.hosts).toEqual([
    "inferact-vllm",
    "deepinfra/fp8",
    "morph/fp8",
  ]);

  const fastest = resolveOpenRouterHostsSync(
    "~deepseek/deepseek-flash-latest",
    "fastest",
    false,
    catalog
  );
  expect(fastest?.hosts).toEqual(["modal/fast", "deepinfra/fp8", "morph/fp8"]);
});

test("offline fallback uses static Flash hosts only for Flash, never for Pro", async () => {
  const offline = () => Promise.reject(new Error("offline"));
  const flash = await resolveOpenRouterHostsAsync(
    DEFAULT_OPENROUTER_MODEL,
    "balanced",
    false,
    offline
  );
  expect(flash?.isStaticFallback).toBe(true);
  expect(flash?.hosts).toEqual(["deepinfra/fp8", "morph/fp8"]);

  const pro = await resolveOpenRouterHostsAsync(
    "deepseek/deepseek-v4-pro-0813",
    "balanced",
    false,
    offline
  );
  expect(pro).toBeUndefined();
});

test("openRouterSettingOverlay produces unique labels, preserves saved custom model offline, and formats captions", async () => {
  const offlineOverlay = openRouterSettingOverlay(
    "deepseek/deepseek-v4-pro-0813",
    "balanced",
    undefined
  );
  expect(
    offlineOverlay.modelChoices.some(
      (c) => c.value === "deepseek/deepseek-v4-pro-0813"
    )
  ).toBe(true);
  const labels = offlineOverlay.modelChoices.map((c) => c.label);
  expect(new Set(labels).size).toBe(labels.length);

  const catalog = await readOpenRouterCatalog(mockFetcher);
  await ensureModelEndpoints(DEFAULT_OPENROUTER_MODEL, catalog!, mockFetcher);
  const liveOverlay = openRouterSettingOverlay(null, "balanced", catalog);
  expect(liveOverlay.modelCaption).toContain("deepinfra/fp8");
  expect(liveOverlay.modelCaption).toContain("$0.098");
  expect(liveOverlay.speedCaption).toContain("modal/fast");
});

test("openRouterRouteFor pins judge, honors custom model/speed on working tiers, and resolvePiRouteOf resolves Pro hosts dynamically", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(((
    url: string
  ) => mockFetcher(String(url))) as unknown as typeof fetch);
  try {
    // Judge stays pinned regardless of openrouter settings
    expect(
      openRouterRouteFor("judge", {
        model: "deepseek/deepseek-v4-pro-0813",
        speed: "cheapest",
      })
    ).toBe(OPENROUTER_MODELS.judge);

    // Cold-start non-Flash working tier defers host expansion to async `askRoutes` (never sends Flash hosts)
    const coldPro = openRouterRouteFor("main", {
      model: "deepseek/deepseek-v4-pro-0813",
      speed: "balanced",
    });
    expect(coldPro).toContain(
      "openrouter:deepseek/deepseek-v4-pro-0813@auto:balanced=high"
    );
    expect(coldPro).not.toContain("deepinfra/fp8");

    // Async pi route resolves Pro's actual ZDR host dynamically
    const piPro = await resolvePiRouteOf("cheap", {
      model: "deepseek/deepseek-v4-pro-0813",
      speed: "balanced",
    });
    expect(piPro.model).toBe("deepseek/deepseek-v4-pro-0813");
    expect(piPro.hosts).toEqual(["relace/pro"]);

    // Once warm, sync piRouteOf also sees the cached host
    const piProSync = piRouteOf("cheap", {
      model: "deepseek/deepseek-v4-pro-0813",
      speed: "balanced",
    });
    expect(piProSync.hosts).toEqual(["relace/pro"]);

    // Default llmFor / providerOf unchanged when openrouter is unset
    expect(llmSpec(llmFor("judge", "openrouter"))).toBe(
      `openrouter/${OPENROUTER_MODELS.judge}`
    );
    expect(providerOf("openrouter").pricedAs).toBe(
      "openrouter:deepseek/deepseek-v4.1-flash-1214"
    );
  } finally {
    fetchSpy.mockRestore();
  }
});
