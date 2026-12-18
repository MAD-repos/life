import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { cliEnv } from "../../../core/cli-env";
import { LIFE_CODE_DIR } from "../../../core/paths";
import { UNDER_AGENT } from "../../../core/write-allowlists";
import { piRouteOf, routingOf } from "../../../models/runtime-auth";
import { readGuardEnv } from "../send-guard-env";
import { EMBEDDED_T3_BASE } from "./t3-server";

const home = join(EMBEDDED_T3_BASE, "pi");

/** T3's Pi instance (`ProviderInstanceConfig`): its CLI, Life's extension, and the environment its tools run in, the agents' mark always (`UNDER_AGENT`). Pure. */
export function piInstanceConfigOf(o: {
  binaryPath: string;
  env: Record<string, string>;
  extension: string;
}) {
  return {
    config: {
      binaryPath: o.binaryPath,
      launchArgs:
        '--offline --no-extensions --extension builtin:mcp --no-context-files --no-skills --tools read,bash,mcp__agent_service__*,mcp__life_connector__* --extension "' +
        o.extension +
        '"',
    },
    driver: "pi",
    enabled: true,
    environment: Object.entries({ ...o.env, ...UNDER_AGENT }).map(
      ([name, value]) => ({
        name,
        value,
        sensitive: false,
      })
    ),
  };
}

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
  return piInstanceConfigOf({
    binaryPath,
    env: { ...cliEnv(), ...readGuardEnv(), PI_CODING_AGENT_DIR: home },
    extension,
  });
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
