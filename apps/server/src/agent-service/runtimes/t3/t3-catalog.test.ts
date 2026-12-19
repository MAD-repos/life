import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selectionChoicesOf } from "../../../agent-service-reads/agent-choices";
import { ModelSelection } from "../../../core/model-selection";
import {
  readT3Catalog,
  refreshAgentChoices,
  requireT3Selection,
  SelectionRefused,
} from "./t3-catalog";

// A made-up driver Life has never heard of: everything below must work for it with no provider-specific code.
const depth = {
  id: "depth",
  label: "Depth",
  options: [
    { id: "shallow", isDefault: true, label: "Shallow" },
    { id: "deep", label: "Deep" },
  ],
  role: "reasoning",
  type: "select",
};
const provider = {
  auth: { status: "authenticated" },
  displayName: "Studio",
  driver: "unfamiliar",
  instanceId: "studio_one",
  models: [
    { capabilities: { optionDescriptors: [depth] }, name: "Fast", slug: "fast-1" },
    {
      capabilities: { optionProfileId: "shared" },
      isDefault: true,
      name: "Big",
      slug: "big-2",
    },
  ],
  status: "ready",
};
const config = {
  modelCapabilityProfiles: {
    shared: [{ id: "verbose", label: "Verbose", type: "boolean" }],
  },
  providers: [
    provider,
    { ...provider, instanceId: "warming", status: "warning" },
    { ...provider, auth: { status: "unauthenticated" }, instanceId: "signed_out" },
  ],
};
const client = { config: () => Promise.resolve(config) };

test("the catalog keeps an unfamiliar driver, drops instances not ready or not signed in, and expands shared option profiles", async () => {
  const catalog = await readT3Catalog(client);
  expect(catalog.map((p) => p.instanceId)).toEqual(["studio_one"]);
  expect(catalog[0]?.models.map((m) => [m.slug, m.options.map((o) => o.id)])).toEqual([
    ["fast-1", ["depth"]],
    ["big-2", ["verbose"]],
  ]);
});

test("a selection is T3's ModelSelection verbatim; a provider name in its place is refused", () => {
  const s = {
    instanceId: "studio_one",
    model: "fast-1",
    options: [{ id: "depth", value: "deep" }],
  };
  expect(ModelSelection.parse(s)).toEqual(s);
  expect(ModelSelection.safeParse({ model: "fast-1", provider: "studio_one" }).success).toBe(false);
  expect(ModelSelection.safeParse({ instanceId: "studio one", model: "fast-1" }).success).toBe(false);
});

test("an unknown, removed or signed-out instance refuses visibly, never another in its place; so do an unknown model or option", async () => {
  for (const instanceId of ["removed", "warming", "signed_out"]) {
    const refused = requireT3Selection(client, { instanceId, model: "fast-1" });
    await expect(refused).rejects.toBeInstanceOf(SelectionRefused);
    await expect(refused).rejects.toThrow(`${instanceId} is not ready on T3`);
  }
  await expect(
    requireT3Selection(client, { instanceId: "studio_one", model: "gone" })
  ).rejects.toThrow("Studio no longer offers gone");
  await expect(
    requireT3Selection(client, {
      instanceId: "studio_one",
      model: "fast-1",
      options: [{ id: "depth", value: "abyssal" }],
    })
  ).rejects.toThrow("has no depth abyssal");
  await expect(
    requireT3Selection(client, {
      instanceId: "studio_one",
      model: "big-2",
      options: [{ id: "verbose", value: "yes" }],
    })
  ).rejects.toThrow("takes on or off for verbose");
});

test("a selection T3 offers runs as given; with no model, on the instance's default model", async () => {
  expect(
    await requireT3Selection(client, {
      instanceId: "studio_one",
      model: "fast-1",
      options: [{ id: "depth", value: "deep" }],
    })
  ).toEqual({
    instanceId: "studio_one",
    model: "fast-1",
    options: [{ id: "depth", value: "deep" }],
  });
  expect(await requireT3Selection(client, { instanceId: "studio_one", model: null })).toEqual({
    instanceId: "studio_one",
    model: "big-2",
  });
});

test("the owner's choices come from the catalog: each instance, model and reasoning value is a pick", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "life-choices-")), "agent-choices.json");
  const choices = await refreshAgentChoices(client, path);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(choices);
  expect(selectionChoicesOf(choices).map((c): unknown => c.value)).toEqual([
    { instanceId: "studio_one", model: "fast-1", options: [{ id: "depth", value: "shallow" }] },
    { instanceId: "studio_one", model: "fast-1", options: [{ id: "depth", value: "deep" }] },
    { instanceId: "studio_one", model: "big-2" },
  ]);
});
