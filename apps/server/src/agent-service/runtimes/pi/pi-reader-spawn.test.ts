import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { access, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_ACTS_ENV } from "../../../core/agent-acts";
import { routingOf } from "../../../models/runtime-auth";
import { setupPiRuntime } from "../../test-support/test-pi-runtime";
import { connectorReadsOf } from "../connector-reads";
import { PI_EXTENSION_ENV } from "./pi-extension";
import { piRowOf, sessionConfigOf } from "./pi-runtime";

// A turn of read-only power (`AgentPower` `reads`: work an unknown sender's words alone started) on pi: its two tool
// servers alone, whatever pi itself offers.

/** A pi spawn writes its session config: slower than a test's default. */
const SPAWN_TIMEOUT_MS = 30_000;
setDefaultTimeout(SPAWN_TIMEOUT_MS);

const { agent, provider } = setupPiRuntime();

describe("a read-only turn on pi", () => {
  it("gets its two tool servers alone on his own Life: no built-in tool, his hooks, instructions, skills, web or login", async () => {
    const claude = await mkdtemp(join(tmpdir(), "life-pi-claude-"));
    await writeFile(join(claude, "CLAUDE.md"), "His rules");
    const place = {
      claude,
      dir: await mkdtemp(join(tmpdir(), "life-pi-reads-")),
      provider: provider.providerOf(routingOf(["host/fp8"])),
    };
    const reader = await piRowOf(true, place).spawn(
      { ...agent, power: "reads" },
      "ref-reader",
      true
    );
    expect(reader.command.join(" ")).toContain(
      "--no-context-files --no-skills --tools mcp__agent_service__*,mcp__life_connector__*"
    );
    expect(reader.env[PI_EXTENSION_ENV.reads]).toBe(
      connectorReadsOf(agent).url
    );
    for (const key of [
      PI_EXTENSION_ENV.own,
      PI_EXTENSION_ENV.hooks,
      PI_EXTENSION_ENV.search,
      PI_EXTENSION_ENV.main,
      AGENT_ACTS_ENV,
    ]) {
      expect(reader.env[key]).toBeUndefined();
    }
    await expect(
      access(join(sessionConfigOf(place.dir, "ref-reader"), "AGENTS.md"))
    ).rejects.toThrow();
  });

  it("leaves the same agent on a full turn one of his own sessions", async () => {
    const place = {
      claude: await mkdtemp(join(tmpdir(), "life-pi-claude-")),
      dir: await mkdtemp(join(tmpdir(), "life-pi-full-")),
      provider: provider.providerOf(routingOf(["host/fp8"])),
    };
    const own = await piRowOf(true, place).spawn(agent, "ref-full", true);
    expect(own.command).not.toContain("--tools");
    expect(own.env[PI_EXTENSION_ENV.own]).toBe("1");
  });
});
