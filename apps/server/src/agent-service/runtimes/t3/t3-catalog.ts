import { z } from "zod";

/** T3's selection wire shape, without provider aliases or Life defaults. */
export const ModelSelection = z.strictObject({
  instanceId: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/u),
  model: z.string().trim().min(1),
  options: z
    .array(
      z.strictObject({
        id: z.string().trim().min(1),
        value: z.union([z.string().trim().min(1), z.boolean()]),
      })
    )
    .optional(),
});
export type ModelSelection = z.infer<typeof ModelSelection>;

const Provider = z
  .object({
    instanceId: z.string(),
    driver: z.string(),
    displayName: z.string(),
    status: z.string(),
    auth: z.object({ status: z.string() }).passthrough(),
    models: z.array(
      z.object({ slug: z.string(), name: z.string() }).passthrough()
    ),
    /**
     * Life's T3 patches 0004 and 0006: whether the driver runs `toolHooks` on every call, takes a thread's host
     * instructions, and keeps the user's own hooks and plugins out under `personalHooksAndPlugins: false`.
     */
    hostHooks: z
      .object({
        toolHooks: z.boolean(),
        hostInstructions: z.boolean(),
        personalConfigOff: z.boolean().optional(),
      })
      .optional(),
  })
  .passthrough();
const Config = z.object({ providers: z.array(Provider) }).passthrough();
export type T3CatalogInstance = z.infer<typeof Provider>;

/**
 * The instances an agent may run on, read fresh on each use (removed instances never survive in a Life-side cache):
 * ready, signed in, and running the send guard as tool hooks on every call with the agent's own instructions per thread
 * and none of the user's own hooks or plugins (`hostHooks`). A driver short of any runs no agent of Life's, whatever it is.
 */
export async function readT3Catalog(client: {
  config: () => Promise<unknown>;
}) {
  const config = Config.parse(await client.config());
  return config.providers.filter(
    (p) =>
      p.status === "ready" &&
      p.auth.status === "authenticated" &&
      p.hostHooks?.toolHooks === true &&
      p.hostHooks.hostInstructions === true &&
      p.hostHooks.personalConfigOff === true
  );
}

/** Refuse before launch; no replacement instance or model is chosen. */
export async function requireT3Selection(
  client: { config: () => Promise<unknown> },
  input: unknown
): Promise<ModelSelection> {
  const selection = ModelSelection.parse(input);
  const instance = (await readT3Catalog(client)).find(
    (p) => p.instanceId === selection.instanceId
  );
  if (!instance) {
    throw new Error(
      `T3 instance ${selection.instanceId} is unavailable or unauthenticated`
    );
  }
  if (!instance.models.some((m) => m.slug === selection.model)) {
    throw new Error(
      `T3 instance ${selection.instanceId} does not offer model ${selection.model}`
    );
  }
  return selection;
}
