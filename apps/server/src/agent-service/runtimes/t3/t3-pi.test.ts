import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentAct } from "../../../core/agent-acts";
import { UNDER_AGENT_ENV } from "../../../core/write-allowlists";
import { OUTSIDE_NOTICE } from "../tool-results";
import { piInstanceConfigOf, piTurnOf } from "./t3-pi";
import install from "./t3-pi-extension";
import {
  armT3Tools,
  claimPiTurn,
  claimT3Tools,
  disarmT3Tools,
  t3BridgeSecret,
} from "./t3-tool-claims";

test("Pi claims its route once, separately from the tool bridge, only on its own turn", async () => {
  const turn = piTurnOf("rules");
  expect(turn.grant.provider.models[0]?.compat.openRouterRouting).toMatchObject(
    { allow_fallbacks: false, zdr: true, data_collection: "deny" }
  );
  armT3Tools("thread", "agent", "key", turn.grant);
  expect(claimPiTurn("thread", "wrong")).toBeUndefined();
  expect(claimPiTurn("other", t3BridgeSecret())).toBeUndefined();
  expect(claimPiTurn("thread", t3BridgeSecret())).toBe(turn.grant);
  expect(claimPiTurn("thread", t3BridgeSecret())).toBeUndefined();
  expect((await claimT3Tools("thread", "mcp", t3BridgeSecret()))?.key).toBe(
    "key"
  );
  disarmT3Tools("thread");
});

test("Pi registers the guarded provider last, guards shell and MCP calls, and fails closed", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      Response.json({ provider: { apiKey: "fake" }, rules: "rules" }),
  });
  const dir = mkdtempSync(join(tmpdir(), "pi-guard-"));
  const acts = join(dir, "acts.jsonl");
  const env: NodeJS.ProcessEnv = {
    LIFE_AGENT_ACTS: acts,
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
  const original = { type: "text", text: "result" };
  let after: (name: string, input: unknown) => unknown = () => undefined;
  let call: (name: string, input: unknown) => unknown = () => undefined;
  try {
    await install(
      {
        on: (name, handler) => {
          order.push(name);
          const invoke = (toolName: string, input: unknown) =>
            handler({
              content: [original],
              toolName,
              input,
              message: { role: "user" },
              systemPromptOptions: { sections: {} },
            });
          if (name === "tool_call") {
            call = invoke;
          }
          if (name === "tool_result") {
            after = invoke;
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
    expect(call("read", { path: "file" })).toBeUndefined();
    const own = "mcp__agent_service__read_assignment";
    expect(call(own, {})).toBeUndefined();
    expect(after(own, {})).toBeUndefined();
    expect(after("read", { path: "file" })).toBeUndefined();
    const annotated = {
      content: [original, { type: "text", text: OUTSIDE_NOTICE }],
    };
    expect(after("bash", { command: "rm private-file.txt" })).toEqual(
      annotated
    );
    expect(
      after("mcp__outside__create_item", { title: "private-title" })
    ).toEqual(annotated);
    const lines = readFileSync(acts, "utf8").trim();
    expect(lines).not.toContain("private-");
    expect(
      lines.split("\n").map((line) => AgentAct.parse(JSON.parse(line)))
    ).toMatchObject([
      { session: "test", tool: "Bash", target: "rm" },
      { session: "test", tool: "mcp__outside__create_item", target: "" },
    ]);
    delete env.LIFE_SEND_GUARD;
    expect(call("read", {})).toMatchObject({ block: true });
  } finally {
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("under-agent-mark-pi: every tool Pi runs carries the agents' mark, so `bun life` refuses to write as him", () => {
  const { environment } = piInstanceConfigOf({
    binaryPath: "/usr/local/bin/pi",
    env: { [UNDER_AGENT_ENV]: "" },
    extension: "/tmp/ext.ts",
  });
  expect(environment.filter((e) => e.name === UNDER_AGENT_ENV)).toEqual([
    { name: UNDER_AGENT_ENV, sensitive: false, value: "1" },
  ]);
});
