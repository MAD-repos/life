import { expect, test } from "bun:test";
import { readT3Refusal } from "./t3-catalog";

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
  models: [{ slug: "new-model", name: "New model" }],
};
const lifeSettings = {
  personalHooksAndPlugins: false,
  toolHooks: [{ argv: ["guard"], event: "preToolUse" }],
};
const refusalOf = (providers: unknown[], settings: unknown = lifeSettings) =>
  readT3Refusal(
    { config: async () => ({ providers, settings }) },
    "new_driver"
  );

test("an unfamiliar driver with every host hook runs, on Life's settings", async () => {
  expect(await refusalOf([provider])).toBeUndefined();
});

test("a missing, unready or signed-out instance refuses in T3's own words", async () => {
  expect(await refusalOf([])).toBe("T3 lists no instance new_driver");
  expect(
    await refusalOf([
      { ...provider, status: "error", message: "Codex CLI not found" },
    ])
  ).toBe("its status is error: Codex CLI not found");
  expect(
    await refusalOf([{ ...provider, auth: { status: "unauthenticated" } }])
  ).toBe("it isn't signed in (unauthenticated)");
});

test("a driver short of any host hook refuses, naming each it lacks", async () => {
  const { hostHooks: _, ...bare } = provider;
  expect(await refusalOf([bare])).toBe(
    "its unfamiliar driver lacks the send guard's tool hooks, host instructions, keeping his own hooks and plugins out"
  );
  expect(
    await refusalOf([
      {
        ...provider,
        hostHooks: { hostInstructions: true, toolHooks: true },
      },
    ])
  ).toBe("its unfamiliar driver lacks keeping his own hooks and plugins out");
});

test("T3 on its defaults (it rejected Life's settings) runs no agent, whatever its drivers report", async () => {
  expect(await refusalOf([provider], {})).toBe(
    "T3 runs without the send guard's tool hooks (it didn't take Life's settings)"
  );
  expect(
    await refusalOf([provider], {
      ...lifeSettings,
      personalHooksAndPlugins: true,
    })
  ).toBe(
    "T3 lets his own hooks and plugins run (it didn't take Life's settings)"
  );
});
