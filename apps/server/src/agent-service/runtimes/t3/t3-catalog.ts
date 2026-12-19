import { z } from "zod";

const Provider = z
  .object({
    instanceId: z.string(),
    driver: z.string(),
    displayName: z.string(),
    status: z.string(),
    message: z.string().optional(),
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
const Config = z
  .object({
    providers: z.array(Provider),
    /** The settings T3 runs on: a settings file it rejected leaves its defaults, without Life's. */
    settings: z
      .object({
        toolHooks: z.array(z.unknown()).optional(),
        personalHooksAndPlugins: z.boolean().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

/**
 * Why instance `instanceId` runs no agent of Life's, in T3's own words where it has them; undefined when it may. An
 * instance may when it is ready, signed in and running the send guard as tool hooks on every call with the agent's own
 * instructions per thread and none of the user's own hooks or plugins (`hostHooks`), on the settings Life wrote (T3
 * runs on its defaults when it rejects the file). A driver short of any runs no agent of Life's, whatever it is. Pure.
 */
export function t3RefusalOf(
  config: z.infer<typeof Config>,
  instanceId: string
): string | undefined {
  const settings = config.settings;
  if ((settings?.toolHooks ?? []).length === 0) {
    return "T3 runs without the send guard's tool hooks (it didn't take Life's settings)";
  }
  if (settings?.personalHooksAndPlugins !== false) {
    return "T3 lets his own hooks and plugins run (it didn't take Life's settings)";
  }
  const p = config.providers.find((each) => each.instanceId === instanceId);
  if (p === undefined) {
    return `T3 lists no instance ${instanceId}`;
  }
  if (p.status !== "ready") {
    return `its status is ${p.status}${p.message === undefined ? "" : `: ${p.message}`}`;
  }
  if (p.auth.status !== "authenticated") {
    return `it isn't signed in (${p.auth.status})`;
  }
  const missing = [
    p.hostHooks?.toolHooks === true ? [] : ["the send guard's tool hooks"],
    p.hostHooks?.hostInstructions === true ? [] : ["host instructions"],
    p.hostHooks?.personalConfigOff === true
      ? []
      : ["keeping his own hooks and plugins out"],
  ].flat();
  return missing.length === 0
    ? undefined
    : `its ${p.driver} driver lacks ${missing.join(", ")}`;
}

/** Why instance `instanceId` runs no agent of Life's now (`t3RefusalOf`), read fresh. */
export async function readT3Refusal(
  client: { config: () => Promise<unknown> },
  instanceId: string
) {
  return t3RefusalOf(Config.parse(await client.config()), instanceId);
}
