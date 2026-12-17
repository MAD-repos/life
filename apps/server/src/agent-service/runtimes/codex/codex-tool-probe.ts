// Exercise the managed code-mode host on synthetic tools before activating a release.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isMac } from "../../../core/platform";
import {
  emitEmptyCompleted,
  isRecord,
  LIFE_WORK_MODELS,
  objOf,
  startCodexLoopback,
} from "../../../models/runtime-auth";
import { guardCommandEnvOf } from "../host-sessions";
import {
  approvalReplyOf,
  codexAppServerCommandOf,
  codexHooksArgOf,
} from "./codex-app-runtime";
import { withMainTools } from "./codex-main-tools";
import { readOwnerTools } from "./codex-owner-tools";
import type { CodexServer } from "./codex-server";
import { codexServerOf } from "./codex-server";
import { readCodexHooksTrust } from "./codex-sessions";
import { MAIN_SESSION_CODEX } from "./codex-thread-params";
import {
  loopbackConfigArgsOf,
  runTurnOnThread,
  verifyCodexAgentUpgrade,
} from "./codex-upgrade";
import type { UpgradeFixture } from "./codex-upgrade-loopback";
import {
  createUpgradeFixture,
  isolatedEnvOf,
  removeUpgradeFixture,
  responseEventsFor,
} from "./codex-upgrade-loopback";

const TIMEOUT = 30_000;
const probeMcp = (seen: string[]): Bun.Server<undefined> =>
  Bun.serve<undefined>({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req: Request): Promise<Response> {
      if (req.method !== "POST") {
        return new Response("", { status: 405 });
      }
      const msg: unknown = await req.json();
      if (!(isRecord(msg) && "id" in msg)) {
        return new Response("", { status: 202 });
      }
      if (msg.method === "tools/call") {
        seen.push(
          `${new URL(req.url).pathname} ${req.headers.get("authorization")}`
        );
      }
      const available = {
        tools: [
          {
            annotations: {
              destructiveHint: false,
              openWorldHint: false,
              readOnlyHint: true,
            },
            description: "Local probe",
            inputSchema: { properties: {}, type: "object" },
            name: "check",
          },
        ],
      };
      const init = {
        capabilities: { tools: {} },
        protocolVersion: isRecord(msg.params) ? msg.params.protocolVersion : "",
        serverInfo: { name: "fixture", version: "1" },
      };
      const replies: Record<string, unknown> = {
        initialize: init,
        "tools/list": available,
      };
      const result = replies[String(msg.method)] ?? {
        content: [{ type: "text", text: "probe-ok" }],
      };
      return Response.json({ jsonrpc: "2.0", id: msg.id, result });
    },
  });

const responses = (): Bun.Server<undefined> => {
  let n = 0;
  return startCodexLoopback((body, send) => {
    if (body.generate === false) {
      emitEmptyCompleted("warmup", send);
      return;
    }
    n += 1;
    const id = `resp_${n}`;
    if (n % 2 === 0) {
      for (const event of responseEventsFor(id, "done")) {
        send(event);
      }
      return;
    }
    const item = {
      ...objOf([["call_id", `call_${n}`]]),
      id: `fc_${n}`,
      input:
        "text(await tools.mcp__agent_service__check({})); text(await tools.mcp__life_connector__check({})); text(await tools.mcp__personal__check({}))",
      name: "exec",
      namespace: "functions",
      type: "custom_tool_call",
    };
    send({ response: { id, status: "in_progress" }, type: "response.created" });
    for (const type of [
      "response.output_item.added",
      "response.output_item.done",
    ]) {
      send(
        objOf([
          ["item", item],
          ["output_index", 0],
          ["type", type],
        ])
      );
    }
    send({
      response: { id, status: "completed", output: [item] },
      type: "response.completed",
    });
  });
};

const checkTurns = async (
  server: CodexServer,
  fixture: UpgradeFixture,
  url: string,
  seen: string[]
): Promise<void> => {
  await writeFile(
    join(fixture.ownerHome, "config.toml"),
    `[mcp_servers.personal]\nurl = "${url}/personal"\n`
  );
  const owner = await readOwnerTools(fixture.ownerHome);
  const config = {
    approvalPolicy: "never",
    config: { ...MAIN_SESSION_CODEX, mcp_servers: owner.servers },
    cwd: fixture.workspace,
    model: LIFE_WORK_MODELS.Astra.model,
    sandbox: "read-only",
  };
  const setup = <T>(key: string, run: () => Promise<T>): Promise<T> =>
    withMainTools(
      fixture.linkedMainHome,
      { key, url: `${url}/tools` },
      `${url}/reads`,
      run
    );
  const start = await setup("cold", () =>
    server.request("thread/start", config)
  );
  const threadId = isRecord(start.thread) ? start.thread.id : undefined;
  if (typeof threadId !== "string") {
    throw new Error("Missing probe thread");
  }
  const probe = async (key: string, isKept: boolean): Promise<void> => {
    await runTurnOnThread(server, threadId, "probe", isKept);
    if (
      seen.splice(0).join(",") !==
      `/tools Bearer ${key},/reads Bearer ${key},/personal null`
    ) {
      throw new Error(
        "Codex lost a tool or mixed Life and personal credentials"
      );
    }
  };
  await probe("cold", false);
  await setup("resume", () =>
    server.request("thread/resume", { ...config, threadId })
  );
  await probe("resume", true);
  await setup("warm", () => server.request("config/mcpServer/reload"));
  await probe("warm", true);
};

const probeTools = async (
  candidate: string,
  fixture: UpgradeFixture
): Promise<void> => {
  const hook = join(fixture.root, "hook.ts");
  const log = join(fixture.root, "hook.log");
  await writeFile(
    hook,
    `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(log)}, JSON.parse(await Bun.stdin.text()).hook_event_name+"\\n");`
  );
  const env = {
    ...isolatedEnvOf(fixture, fixture.linkedMainHome),
    ...guardCommandEnvOf(hook),
  };
  const hooks = codexHooksArgOf(await readCodexHooksTrust(candidate, env));
  const seen: string[] = [];
  const mcp = probeMcp(seen);
  const api = responses();
  let server: CodexServer | undefined;
  try {
    const command = codexAppServerCommandOf(
      candidate,
      loopbackConfigArgsOf(api.port ?? 0, ["-c", hooks])
    );
    server = await codexServerOf(
      async () => ({ command, env }),
      (m, p) => approvalReplyOf(m, p, true),
      TIMEOUT,
      TIMEOUT
    )();
    await checkTurns(server, fixture, `http://127.0.0.1:${mcp.port}`, seen);
    if (!(await readFile(log, "utf8")).includes("PreToolUse")) {
      throw new Error("Codex did not invoke the guard");
    }
  } finally {
    await server?.close();
    mcp.stop(true);
    api.stop(true);
  }
};

export const verifyManagedCodexUpgrade = async (
  candidate: string,
  previous?: string
): Promise<void> => {
  await verifyCodexAgentUpgrade(candidate, previous);
  if (!isMac) {
    return;
  }
  const fixture = await createUpgradeFixture();
  try {
    await probeTools(candidate, fixture);
  } finally {
    await removeUpgradeFixture(fixture);
  }
};
