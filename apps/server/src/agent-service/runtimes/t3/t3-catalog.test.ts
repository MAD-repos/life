import { expect, test } from "bun:test";
import {
  ModelSelection,
  readT3Catalog,
  requireT3Selection,
} from "./t3-catalog";

const provider = {
  instanceId: "new_driver",
  driver: "unfamiliar",
  displayName: "New instance",
  status: "ready",
  auth: { status: "authenticated" },
  hostHooks: {
    toolHooks: true,
    hostInstructions: true,
    personalConfigOff: true,
  },
  models: [
    {
      slug: "new-model",
      name: "New model",
      capabilities: {
        optionDescriptors: [
          {
            id: "depth",
            type: "select",
            options: [{ id: "deep", label: "Deep" }],
          },
        ],
      },
    },
  ],
};
const client = { config: async () => ({ providers: [provider] }) };
test("catalog keeps unfamiliar drivers and their descriptors", async () => {
  expect(await readT3Catalog(client)).toEqual([provider]);
});
test("catalog excludes unready or unauthenticated instances", async () => {
  expect(
    await readT3Catalog({
      config: async () => ({
        providers: [
          { ...provider, status: "warning" },
          { ...provider, auth: { status: "unknown" } },
        ],
      }),
    })
  ).toEqual([]);
});
test("catalog lists only instances with every host hook: missing host instructions, tool hooks, the user's own hooks and plugins kept out, or none, lists nothing", async () => {
  const { hostHooks: _, ...bare } = provider;
  expect(
    await readT3Catalog({
      config: async () => ({
        providers: [
          bare,
          {
            ...provider,
            hostHooks: {
              toolHooks: true,
              hostInstructions: false,
              personalConfigOff: true,
            },
          },
          {
            ...provider,
            hostHooks: {
              toolHooks: false,
              hostInstructions: true,
              personalConfigOff: true,
            },
          },
          {
            ...provider,
            hostHooks: { toolHooks: true, hostInstructions: true },
          },
        ],
      }),
    })
  ).toEqual([]);
});
test("selection retains T3 options and refuses provider aliases", () => {
  const selection = {
    instanceId: "new_driver",
    model: "new-model",
    options: [{ id: "depth", value: "deep" }],
  };
  expect(ModelSelection.parse(selection)).toEqual(selection);
  expect(
    ModelSelection.safeParse({ provider: "new_driver", model: "new-model" })
      .success
  ).toBe(false);
});
test("unknown or removed instance refuses without fallback", async () => {
  await expect(
    requireT3Selection(client, { instanceId: "removed", model: "new-model" })
  ).rejects.toThrow("unavailable");
  await expect(
    requireT3Selection(client, { instanceId: "new_driver", model: "gone" })
  ).rejects.toThrow("does not offer");
  expect(
    await requireT3Selection(client, {
      instanceId: "new_driver",
      model: "new-model",
    })
  ).toEqual({ instanceId: "new_driver", model: "new-model" });
});
