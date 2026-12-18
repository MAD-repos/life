import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { cliEnv } from "../../../core/cli-env";
import { LIFE_CODE_DIR } from "../../../core/paths";
import { piRouteOf, routingOf } from "../../../models/runtime-auth";
import { readGuardEnv } from "../send-guard-env";
import { EMBEDDED_T3_BASE } from "./t3-server";

const home = join(EMBEDDED_T3_BASE, "pi");
// Privacy: the prompt and tool results go to OpenRouter on Life's zero-retention hosts. Off: choose another runtime.
export function piInstanceOf() {
  const binaryPath = Bun.which("pi");
  const key = process.env.OPENROUTER_API_KEY;
  const extension = ["js", "ts"]
    .map((e) =>
      join(
        LIFE_CODE_DIR,
        "apps/server/src/agent-service/runtimes/t3/t3-pi-extension." + e
      )
    )
    .find(existsSync);
  if (!(binaryPath && key && extension !== undefined)) {
    return undefined;
  }
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const env = {
    ...cliEnv(),
    ...readGuardEnv(),
    PI_CODING_AGENT_DIR: home,
  };
  return {
    config: {
      binaryPath,
      launchArgs:
        '--offline --no-extensions --extension builtin:mcp --no-context-files --no-skills --tools read,bash,mcp__agent_service__*,mcp__life_connector__* --extension "' +
        extension +
        '"',
    },
    driver: "pi",
    enabled: true,
    environment: Object.entries(env).map(([name, value]) => ({
      name,
      value,
      sensitive: false,
    })),
  };
}

export function piTurnOf(rules: string) {
  const route = piRouteOf();
  const provider = {
    api: "openai-completions",
    baseUrl: route.baseUrl,
    models: [
      {
        compat: { openRouterRouting: routingOf(route.hosts) },
        contextWindow: route.contextTokens,
        cost: { cacheRead: 0, cacheWrite: 0, input: 0, output: 0 },
        id: route.model,
        input: ["text", "image"],
        maxTokens: 16_384,
        name: route.model,
        reasoning: true,
      },
    ],
  };
  return {
    model: route.model,
    grant: {
      provider: { ...provider, apiKey: process.env.OPENROUTER_API_KEY },
      rules,
    },
  };
}

// The extension reports only the provider's cumulative charge. A missing receipt is unknown.
export function piBillOf(thread: string) {
  const path = join(home, "turn-" + encodeURIComponent(thread) + ".usd");
  rmSync(path, { force: true });
  return () => {
    try {
      const cost: unknown = JSON.parse(readFileSync(path, "utf8"));
      rmSync(path, { force: true });
      return typeof cost === "number" ? cost : null;
    } catch {
      return null;
    }
  };
}
