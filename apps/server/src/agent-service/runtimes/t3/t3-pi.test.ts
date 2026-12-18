import { expect, test } from "bun:test";
import { join } from "node:path";
import { piTurnOf } from "./t3-pi";
import install from "./t3-pi-extension";
import {
  armT3Tools,
  claimPiTurn,
  claimT3Tools,
  disarmT3Tools,
  t3BridgeSecret,
} from "./t3-tool-claims";

test("Pi claims its route once, separately from the tool bridge, only on its own turn", () => {
  const turn = piTurnOf("rules");
  expect(turn.grant.provider.models[0]?.compat.openRouterRouting).toMatchObject(
    { allow_fallbacks: false, zdr: true, data_collection: "deny" }
  );
  armT3Tools("thread", "agent", "key", turn.grant);
  expect(claimPiTurn("thread", "wrong")).toBeUndefined();
  expect(claimPiTurn("other", t3BridgeSecret())).toBeUndefined();
  expect(claimPiTurn("thread", t3BridgeSecret())).toBe(turn.grant);
  expect(claimPiTurn("thread", t3BridgeSecret())).toBeUndefined();
  expect(claimT3Tools("thread", "mcp", t3BridgeSecret())?.key).toBe("key");
  disarmT3Tools("thread");
});

test("Pi registers the guarded provider last, guards shell and MCP calls, and fails closed", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      Response.json({ provider: { apiKey: "fake" }, rules: "rules" }),
  });
  const env: NodeJS.ProcessEnv = {
    LIFE_BUN: process.execPath,
    LIFE_SEND_GUARD: join(import.meta.dir, "../send-guard-hook.ts"),
    LIFE_SEND_FACTS: '{"ownAddresses":[]}',
    PI_CODING_AGENT_DIR: import.meta.dir,
    T3CODE_THREAD_ID: "test",
    LIFE_PI_SERVERS: JSON.stringify([
      {
        name: "agent_service",
        transport: {
          type: "stdio",
          command: "fake",
          args: [],
          env: [{ name: "LIFE_T3_TOOLS_CLAIM", value: server.url.href }],
        },
      },
    ]),
  };
  const order: string[] = [];
  let call: (name: string, input: unknown) => unknown = () => undefined;
  try {
    await install(
      {
        on: (name, handler) => {
          order.push(name);
          if (name === "tool_call") {
            call = (toolName, input) =>
              handler({
                toolName,
                input,
                message: { role: "user" },
                systemPromptOptions: { sections: {} },
              });
          }
        },
        registerMcpServer: (name) => {
          order.push(name);
        },
        registerProvider: (name) => {
          order.push(name);
        },
      },
      env
    );
    expect(order.slice(-2)).toEqual(["agent_service", "life"]);
    expect(env.LIFE_PI_SERVERS).toBeUndefined();
    expect(call("bash", { command: "pwd" })).toBeUndefined();
    expect(
      call("bash", { command: "gog gmail send --to a@example.org --body hi" })
    ).toMatchObject({ block: true });
    expect(call("mcp__x__change_directory_entry", {})).toMatchObject({
      block: true,
    });
    delete env.LIFE_SEND_GUARD;
    expect(call("read", {})).toMatchObject({ block: true });
  } finally {
    server.stop(true);
  }
});
