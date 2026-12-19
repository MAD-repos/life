import { z } from "zod";
import type { AgentChoices } from "../../../agent-service-reads/agent-choices";
import { clock } from "../../../core/clock";
import { writeJson } from "../../../core/files";
import type { ModelSelection, SelectionOption } from "../../../core/model-selection";
import { AGENT_CHOICES } from "../../../core/paths";

// T3's catalog of what an agent can run on, read over its own `server.getConfig` (`config.providers`, one per provider
// instance): Life lists the instances that are ready and signed in, with their models and each model's options, and
// names no driver. A selection is checked against it before a turn starts; an instance or model it no longer lists
// refuses, visibly, and nothing is picked in its place.

const Descriptor = z
  .object({
    id: z.string(),
    label: z.string(),
    options: z
      .array(
        z
          .object({
            id: z.string(),
            isDefault: z.boolean().optional(),
            label: z.string(),
          })
          .passthrough()
      )
      .optional(),
    role: z.string().optional(),
    type: z.string(),
  })
  .passthrough();
type Descriptor = z.infer<typeof Descriptor>;

const Model = z
  .object({
    capabilities: z
      .object({
        optionDescriptors: z.array(Descriptor).optional(),
        optionProfileId: z.string().optional(),
      })
      .passthrough()
      .nullish(),
    isDefault: z.boolean().optional(),
    name: z.string(),
    slug: z.string(),
  })
  .passthrough();

const Instance = z
  .object({
    auth: z.object({ status: z.string() }).passthrough(),
    displayName: z.string().optional(),
    driver: z.string(),
    instanceId: z.string(),
    models: z.array(Model),
    status: z.string(),
  })
  .passthrough();
export type T3CatalogInstance = z.infer<typeof Instance>;

const Config = z
  .object({
    modelCapabilityProfiles: z.record(z.string(), z.array(Descriptor)).optional(),
    providers: z.array(Instance),
  })
  .passthrough();

/** What the catalog read needs of a T3 client (`T3Client.config`). */
export interface T3CatalogClient {
  config: () => Promise<unknown>;
}

/** A model's option descriptors, inline or from the config's shared profiles. */
const descriptorsOf = (
  m: z.infer<typeof Model>,
  profiles: Record<string, Descriptor[]> | undefined
): Descriptor[] =>
  m.capabilities?.optionDescriptors ??
  (m.capabilities?.optionProfileId
    ? (profiles?.[m.capabilities.optionProfileId] ?? [])
    : []);

/**
 * T3's instances an agent can run on now: ready and signed in, each model with its option descriptors. Read fresh on
 * each use: an instance T3 removed never lingers in a copy of Life's.
 */
export async function readT3Catalog(client: T3CatalogClient) {
  const config = Config.parse(await client.config());
  return config.providers
    .filter((p) => p.status === "ready" && p.auth.status === "authenticated")
    .map((p) => ({
      displayName: p.displayName,
      driver: p.driver,
      instanceId: p.instanceId,
      models: p.models.map((m) => ({
        isDefault: m.isDefault === true,
        name: m.name,
        options: descriptorsOf(m, config.modelCapabilityProfiles),
        slug: m.slug,
      })),
    }));
}
export type T3Catalog = Awaited<ReturnType<typeof readT3Catalog>>;

/** A refusal to run on a selection T3 does not offer now: its words are shown as the start's or turn's block. */
export class SelectionRefused extends Error {}

/** Why option `o` is not one model `m` takes; none when it is. */
function optionRefusalOf(
  o: SelectionOption,
  descriptors: readonly Descriptor[]
): string | undefined {
  const d = descriptors.find((x) => x.id === o.id);
  if (!d) {
    return `has no option ${o.id}`;
  }
  if (d.type === "boolean") {
    return typeof o.value === "boolean" ? undefined : `takes on or off for ${o.id}`;
  }
  return d.options?.some((v) => v.id === o.value)
    ? undefined
    : `has no ${o.id} ${String(o.value)}`;
}

/**
 * Selection `s` checked against T3's catalog now, its model the instance's default when it names none; refused
 * (`SelectionRefused`, the reason in words) when T3 lists no such ready instance, model or option. Never another
 * instance or model in its place.
 */
export async function requireT3Selection(
  client: T3CatalogClient,
  s: { instanceId: string; model?: string | null; options?: readonly SelectionOption[] }
): Promise<ModelSelection> {
  const instance = (await readT3Catalog(client)).find(
    (p) => p.instanceId === s.instanceId
  );
  if (!instance) {
    throw new SelectionRefused(
      `${s.instanceId} is not ready on T3 (removed, signed out or off): pick another in Settings › Agents`
    );
  }
  const name = instance.displayName ?? instance.instanceId;
  const named = s.model ?? null;
  const model =
    named === null
      ? (instance.models.find((m) => m.isDefault) ?? instance.models[0])
      : instance.models.find((m) => m.slug === named);
  if (model === undefined) {
    throw new SelectionRefused(
      named === null
        ? `${name} offers no model`
        : `${name} no longer offers ${named}: pick another model in Settings › Agents`
    );
  }
  for (const o of s.options ?? []) {
    const why = optionRefusalOf(o, model.options);
    if (why !== undefined) {
      throw new SelectionRefused(`${name} · ${model.name} ${why}`);
    }
  }
  return {
    instanceId: instance.instanceId,
    model: model.slug,
    ...(s.options && s.options.length > 0 ? { options: [...s.options] } : {}),
  };
}

/** The catalog as the owner picks from it (`AgentChoices`): each instance's words, its models and their options. */
export const agentChoicesOf = (catalog: T3Catalog): AgentChoices => ({
  at: clock().toISOString(),
  instances: catalog.map((p) => ({
    instanceId: p.instanceId,
    label: p.displayName ?? p.instanceId,
    models: p.models.map((m) => ({
      id: m.slug,
      ...(m.isDefault ? { isDefault: true } : {}),
      name: m.name,
      options: m.options.flatMap((d) =>
        d.type === "select" || d.type === "boolean"
          ? [
              {
                id: d.id,
                label: d.label,
                ...(d.role === "reasoning" || d.role === "mode"
                  ? { role: d.role }
                  : {}),
                type: d.type,
                ...(d.type === "select"
                  ? {
                      values: (d.options ?? []).map((v) => ({
                        id: v.id,
                        isDefault: v.isDefault === true ? true : undefined,
                        label: v.label,
                      })),
                    }
                  : {}),
              },
            ]
          : []
      ),
    })),
  })),
});

/** Reads T3's catalog and keeps it as the owner's choices (`AGENT_CHOICES`), for his settings and agents' pages. */
export async function refreshAgentChoices(
  client: T3CatalogClient,
  path = AGENT_CHOICES
) {
  const choices = agentChoicesOf(await readT3Catalog(client));
  writeJson(path, choices);
  return choices;
}
