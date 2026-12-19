import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentSelectionSettingsOf,
  convertAgentSelectionSettings,
} from "./convert-agent-selection";

// Made-up models; the shape is what an installation from before T3 selections holds.
const old = {
  agentService: {
    defaultRuntime: "codex",
    off: true,
    roleRuntimes: { main: "claude", siri: "pi" },
    runtimes: {
      claude: { model: "made-up-claude" },
      codex: { effort: "medium", model: "made-up-codex" },
    },
  },
};

test("runtime settings become T3 selections; a runtime with no model set is dropped, to be picked again", () => {
  expect(agentSelectionSettingsOf(old)).toStrictEqual({
    agentService: {
      defaultSelection: {
        instanceId: "codex",
        model: "made-up-codex",
        options: [{ id: "reasoningEffort", value: "medium" }],
      },
      off: true,
      roleSelections: {
        main: { instanceId: "claudeAgent", model: "made-up-claude" },
      },
    },
  });
  const converted = agentSelectionSettingsOf(old);
  expect(agentSelectionSettingsOf(converted)).toBe(converted);
});

test("the file is converted once, whole, beside a dated copy", () => {
  const dir = mkdtempSync(join(tmpdir(), "life-convert-selection-"));
  const path = join(dir, "settings.json");
  writeFileSync(path, JSON.stringify(old));
  expect(convertAgentSelectionSettings(path)).toBe(true);
  expect(convertAgentSelectionSettings(path)).toBe(false);
  expect(JSON.parse(readFileSync(path, "utf8")).agentService).toMatchObject({
    defaultSelection: { instanceId: "codex" },
  });
  expect(
    readdirSync(dir).filter((f) => f.startsWith("settings.json.before-agent-selection-"))
  ).toHaveLength(1);
});
