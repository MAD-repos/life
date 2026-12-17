import { describe, expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HOME } from "../../../core/platform";
import { agent } from "../../test-support/codex-app-fixture";
import { sendRefusalOf } from "../send-guard";
import { readOwnerTools } from "./codex-owner-tools";
import {
  codexThreadParamsOf,
  READER_CODEX,
  readCodexThreadParams,
  SECOND_LIFE_CODEX,
} from "./codex-thread-params";

const config = `model="other"
approval_policy="on-request"
[hooks]
[skills.bundled]
enabled=false
[mcp_servers.browser]
command="example"
disabled_tools=["post"]
[mcp_servers.off]
command="disabled"
enabled=false
[mcp_servers.life]
url="http://127.0.0.1/owner"
[mcp_servers.duplicate]
url="http://127.0.0.1/owner"
[mcp_servers.agent_service]
command="collision"
[mcp_servers.life_connector]
command="collision"
`;
describe("native Codex", () => {
  test("only full Ask Life inherits personal MCP and skill settings, with Life authorities kept separate", async () => {
    const home = join(HOME, ".codex");
    await mkdir(home, { recursive: true });
    const file = join(home, "config.toml");
    await writeFile(file, config, { flag: "wx" });
    try {
      const main = { ...agent, isMainSession: true };
      const owner = await readOwnerTools();
      const full = await readCodexThreadParams(main, true, false, true);
      const tools = {
        browser: {
          command: "example",
          ...Object.fromEntries([["disabled_tools", ["post"]]]),
        },
        off: { command: "disabled", enabled: false },
      };
      expect(full.config.mcp_servers).toStrictEqual(tools);
      expect(full.config.skills).toStrictEqual({ bundled: { enabled: false } });
      expect(full.config).not.toHaveProperty("hooks");
      expect(full.config.model).not.toBe("other");
      expect(full.approvalPolicy).toBe("never");
      const cold = codexThreadParamsOf(main, true, false, false, owner).config;
      expect(cold.mcp_servers).toMatchObject(tools);
      expect(JSON.stringify(cold)).not.toContain("collision");
      expect(JSON.stringify(cold)).not.toContain("/owner");
      expect(
        sendRefusalOf({ tool_name: "mcp__browser__send" }, { ownAddresses: [] })
      ).toContain("send guard");
      const reader = codexThreadParamsOf(
        { ...main, power: "reads" },
        true,
        false,
        false,
        owner
      );
      const second = codexThreadParamsOf(main, false, false, false, owner);
      expect(reader.config).toMatchObject(READER_CODEX);
      expect(second.config).toMatchObject(SECOND_LIFE_CODEX);
      for (const params of [reader, second]) {
        expect(params.config.mcp_servers).not.toHaveProperty("browser");
        expect(params.approvalPolicy).toBe("on-request");
      }
      await writeFile(file, "[unreadable");
      expect(await readOwnerTools()).toStrictEqual({});
    } finally {
      await rm(file);
    }
  });
});
