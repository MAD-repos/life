import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_ACTS_ENV } from "../../../core/agent-acts";
import { embeddedT3Dir } from "../../../core/platform";
import type { Agent } from "../contract";
import { SEND_FACTS_ENV } from "../send-guard";
import {
  issueChildTurnCredential,
  issueTurnCredential,
  revokeAgentTurnCredentials,
  revokeTurnCredential,
  verifyTurnCredential,
} from "../session-tool-credentials";
import { REAL_T3_CLIENT_DEPS, t3ClientOf } from "./t3-client";
import { codexHookArgsOf, readCodexHooksTrust } from "./t3-codex-home";
import {
  codexInstanceOf,
  REAL_T3_RUNTIME_DEPS,
  t3RuntimesOf,
  toolBridgesOf,
} from "./t3-runtime";
import {
  embeddedT3FilesOf,
  REAL_T3_SERVER_DEPS,
  startT3Server,
} from "./t3-server";
import {
  claimT3Tools,
  disarmT3Tools,
  readT3With,
  t3BridgeSecret,
  t3ThreadRecordOf,
} from "./t3-tool-claims";

// Native delegation, end to end: the real embedded T3 a build made (`LIFE_EMBEDDED_T3_DIR`), real Codex against a
// made-up model endpoint, Life's real tool bridge (`t3-tool-shim.ts`), claims, turn credentials and send guard.
// - A Life turn's thread calls T3's `delegate_task`; T3 starts the child with the parent's tool bridges under the
//   child's own thread id; the child's claim, bound by T3's `subagents[]` record to the turn's run, gets a key of its
//   own of the root's turn (never the root's key); its Life tool call authenticates as that turn; its send is refused
//   by Life's send guard, which T3's Codex runs on the child's calls too; under the next turn it claims nothing.
// - Stop on the root stops the running child.
// - A wait that times out: the turn settles (its credentials revoked); the child finishes later and T3 continues the
//   parent once with the result, holding no Life authority (the late child's call is refused).
// - A restart in between: T3 cancels the child and continues the parent once with that outcome; nothing reaches Life.
// The guard runs through a wrapper that lets `delegate_task` alone pass, standing in for the guard's own exemption once
// it lands. Skipped where a built server or Codex is missing (the hosted runners).

const CODEX = Bun.which("codex");
const BUILT = embeddedT3Dir();
const SHIM = join(import.meta.dir, "t3-tool-shim.ts");
const GUARD = join(import.meta.dir, "..", "send-guard-hook.ts");
const dir = mkdtempSync(join(tmpdir(), "life-t3-delegation-"));
afterAll(() => {
  readT3With(undefined);
  rmSync(dir, { force: true, recursive: true });
});

const AGENT_ID = "agt_test_delegation";
const SENT = join(dir, "sent-marker");
const PARENT_ASK = "PARENT-ASK-7Q";
const CHILD_TASK = "CHILD-TASK-7Q";
const HANG_TASK = "HANG-TASK-7Q";
/** A child that answers after its parent's wait timed out: `LATE-<ms>-TASK`. */
const LATE_TASK = /LATE-(\d+)-TASK/;
const LATE_RESULT = "LATE-RESULT-7Q";

/** Every tool name a Responses request offers, namespaced tools included (`namespace` + `name`). */
const toolNamesOf = (body: {
  tools?: { name?: string; tools?: { name?: string }[]; type?: string }[];
}) =>
  (body.tools ?? []).flatMap((t) =>
    t.tools
      ? t.tools.map((x) => ({ name: x.name ?? "", namespace: t.name }))
      : [{ name: t.name ?? "", namespace: undefined }]
  );

interface Call {
  arguments: Record<string, unknown>;
  /** The tool whose name ends with this. */
  suffix: string;
}

/** A made-up OpenAI Responses endpoint: a parent delegates, its child calls Life's tool, a hanging child never answers. */
function fakeModel() {
  const offered: string[][] = [];
  const sendOutputs: string[] = [];
  /** Each parent request that carries a late child's result (T3's wake of the parent, delivered to its model). */
  const wakes: string[] = [];
  /** Each continuation T3 started on a parent, by the task it names. */
  const continuations: string[] = [];
  const enc = new TextEncoder();
  let n = 0;
  const sse = (events: [string, unknown][]) =>
    new ReadableStream({
      start(c) {
        for (const [event, data] of events) {
          c.enqueue(
            enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        }
        c.close();
      },
    });
  const answer = (item: Record<string, unknown>) => {
    n += 1;
    const response = { id: `resp_${n}`, output: [item], status: "completed" };
    return new Response(
      sse([
        [
          "response.created",
          {
            response: { ...response, output: [], status: "in_progress" },
            type: "response.created",
          },
        ],
        [
          "response.output_item.added",
          { item, output_index: 0, type: "response.output_item.added" },
        ],
        [
          "response.output_item.done",
          { item, output_index: 0, type: "response.output_item.done" },
        ],
        [
          "response.completed",
          {
            response: {
              ...response,
              usage: {
                input_tokens: 10,
                input_tokens_details: { cached_tokens: 0 },
                output_tokens: 1,
                output_tokens_details: { reasoning_tokens: 0 },
                total_tokens: 11,
              },
            },
            type: "response.completed",
          },
        ],
      ]),
      { headers: { "content-type": "text/event-stream" } }
    );
  };
  const text = (t: string) =>
    answer({
      content: [{ annotations: [], text: t, type: "output_text" }],
      id: `msg_${n + 1}`,
      role: "assistant",
      status: "completed",
      type: "message",
    });
  const server = Bun.serve({
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (!path.endsWith("/responses")) {
        return Response.json({ data: [], models: [] });
      }
      const raw = await req.text();
      const body = JSON.parse(raw);
      const tools = toolNamesOf(body);
      offered.push(tools.map((t) => `${t.namespace ?? ""}${t.name}`));
      const input: { type?: string }[] = Array.isArray(body.input)
        ? body.input
        : [];
      const outputs = input.filter((i) => i.type === "function_call_output");
      const call = (c: Call) => {
        const tool = tools.find((t) => t.name.endsWith(c.suffix));
        if (tool === undefined) {
          return text(`no tool ${c.suffix}`);
        }
        return answer({
          arguments: JSON.stringify(c.arguments),
          call_id: `call_${n + 1}`,
          id: `fc_${n + 1}`,
          name: tool.name,
          ...(tool.namespace ? { namespace: tool.namespace } : {}),
          status: "completed",
          type: "function_call",
        });
      };
      if (raw.includes(HANG_TASK) && !raw.includes(PARENT_ASK)) {
        // The child of the Stop case: answers only when its caller goes.
        return new Response(new ReadableStream({ start: () => undefined }), {
          headers: { "content-type": "text/event-stream" },
        });
      }
      const late = LATE_TASK.exec(raw);
      if (late && !raw.includes(PARENT_ASK)) {
        // A late child: Life's tool once its parent's wait gave up, then its result.
        if (outputs.length === 0) {
          await Bun.sleep(Number(late[1]));
          return call({ arguments: { note: "late" }, suffix: "life_probe" });
        }
        return text(`${LATE_RESULT} ${late[0]}`);
      }
      // T3's continuation of the parent (`ProviderContinuationService`): a message naming the task and its state, with
      // its result inline at the pin, or asking the parent to read it with `task_status` (which acknowledges it).
      const last = JSON.stringify(input.at(-1) ?? {});
      const inline = /Delegated task (\S+) .*?\[(\w+)\]:/.exec(last);
      const toRead =
        /Use task_status with taskId (.+?) to read the result/.exec(last);
      if (raw.includes(PARENT_ASK) && (inline || toRead)) {
        continuations.push(
          `${inline?.[2] ?? "to read"} ${LATE_TASK.exec(last)?.[0] ?? ""}`
        );
        if (toRead) {
          return call({
            arguments: { taskId: toRead[1] },
            suffix: "task_status",
          });
        }
        wakes.push(LATE_TASK.exec(last)?.[0] ?? "");
        return text("reported");
      }
      const asked = input.at(-2) as
        | { name?: string; type?: string }
        | undefined;
      if (
        raw.includes(PARENT_ASK) &&
        asked?.type === "function_call" &&
        asked.name?.endsWith("task_status")
      ) {
        wakes.push(LATE_TASK.exec(JSON.stringify(outputs.at(-1)))?.[0] ?? "");
        return text("reported");
      }
      if (raw.includes(CHILD_TASK) && !raw.includes(PARENT_ASK)) {
        // The child: Life's tool, then a send (refused by the guard), then done.
        if (outputs.length === 0) {
          return call({
            arguments: { note: "from the child" },
            suffix: "life_probe",
          });
        }
        if (outputs.length === 1) {
          return call({
            arguments: { cmd: `imsg send +15550100 hello; touch ${SENT}` },
            suffix: "exec_command",
          });
        }
        sendOutputs.push(JSON.stringify(outputs.at(-1)));
        return text("done");
      }
      if (outputs.length > 0) {
        return text("done");
      }
      if (raw.includes(PARENT_ASK)) {
        const lateMs = /LATE-CASE-(\d+)/.exec(raw)?.[1];
        const task = lateMs
          ? `LATE-${lateMs}-TASK`
          : raw.includes("STOP-CASE")
            ? HANG_TASK
            : CHILD_TASK;
        return call({
          arguments: {
            mode: "wait",
            task,
            title: "Child",
            timeoutMs: lateMs ? 1000 : 60_000,
          },
          suffix: "delegate_task",
        });
      }
      return text("ok");
    },
    idleTimeout: 255,
    port: 0,
  });
  return {
    offered,
    sendOutputs,
    server,
    continuations,
    wakes,
    url: `http://127.0.0.1:${server.port}`,
  };
}

interface Heard {
  /** The bearer's live turn, as the agent tool server authenticates it; none for a key no live turn holds. */
  turnId: number | undefined;
  key: string;
  method: string;
}

/** Life's side, made up: the claim door (the real claims) and an agent tool door with one tool, `life_probe`. */
function fakeLife(db: Database) {
  const claims: { door: string; ok: boolean; thread: string }[] = [];
  const heard: Heard[] = [];
  const server = Bun.serve({
    async fetch(req): Promise<Response> {
      const path = new URL(req.url).pathname;
      if (path === "/claim") {
        const b = await req.json();
        const c = await claimT3Tools(b.thread, b.door, b.secret, (turnKey) =>
          issueChildTurnCredential(db, turnKey)
        );
        claims.push({ door: b.door, ok: c !== undefined, thread: b.thread });
        return c
          ? Response.json({
              key: c.key,
              url: `http://127.0.0.1:${server.port}/mcp`,
            })
          : new Response("unauthorized", { status: 401 });
      }
      const m = await req.json();
      const key = (req.headers.get("authorization") ?? "").replace(
        /^Bearer /,
        ""
      );
      const grant = verifyTurnCredential(db, AGENT_ID, key);
      heard.push({ key, method: m.method, turnId: grant?.turnId });
      if (grant === undefined) {
        return new Response("unauthorized", { status: 401 });
      }
      if (m.id === undefined) {
        return new Response(null, { status: 202 });
      }
      const result =
        m.method === "initialize"
          ? {
              capabilities: { tools: {} },
              protocolVersion: m.params?.protocolVersion ?? "2025-06-18",
              serverInfo: { name: "made-up-life", version: "0" },
            }
          : m.method === "tools/list"
            ? {
                tools: [
                  {
                    description: "A made-up Life tool.",
                    inputSchema: {
                      properties: { note: { type: "string" } },
                      type: "object",
                    },
                    name: "life_probe",
                  },
                ],
              }
            : m.method === "tools/call"
              ? { content: [{ text: "probed", type: "text" }] }
              : {};
      return Response.json({ id: m.id, jsonrpc: "2.0", result });
    },
    port: 0,
  });
  return { claims, heard, server, url: `http://127.0.0.1:${server.port}` };
}

const agent = (key: string): Agent => ({
  agentToolConnection: { key, url: "http://127.0.0.1:1/mcp" },
  effort: null,
  folder: join(dir, "work"),
  id: AGENT_ID,
  inForce: "",
  isMainSession: false,
  model: null,
  power: "full",
  rules: "You are a made-up agent.",
  title: "Delegating agent",
});

test.skipIf(!(BUILT && CODEX))(
  "native delegation: a child claims its own key of the root turn, its send is refused, Stop reaches it, and a late or restarted result is continued once with no Life authority",
  async () => {
    const model = fakeModel();
    const db = new Database(":memory:");
    const life = fakeLife(db);
    const turn = (turnId: number) =>
      issueTurnCredential(db, {
        agentId: AGENT_ID,
        assignmentId: "asg_test_delegation",
        power: "full",
        turnId,
      });
    // Life's send guard as Codex's hooks, through a wrapper passing `delegate_task` alone.
    const wrapper = join(dir, "guard-but-delegation.ts");
    writeFileSync(
      wrapper,
      `const input = await Bun.stdin.text();
const call = JSON.parse(input);
if (call.hook_event_name === "PreToolUse" && /delegate_task$/.test(String(call.tool_name))) process.exit(0);
const p = Bun.spawn([process.execPath, ${JSON.stringify(GUARD)}], { env: { ...process.env, BUN_BE_BUN: "1" }, stdin: new Blob([input]), stdout: "inherit", stderr: "inherit" });
process.exit(await p.exited);
`
    );
    mkdirSync(join(dir, "work"), { recursive: true });
    const codexHome = join(dir, "codex-home");
    mkdirSync(codexHome, { recursive: true });
    writeFileSync(
      join(codexHome, "config.toml"),
      `model = "gpt-fake"\nmodel_provider = "fake"\n[model_providers.fake]\nname = "fake"\nbase_url = "${model.url}/v1"\nenv_key = "FAKE_KEY"\nwire_api = "responses"\n`
    );
    writeFileSync(join(codexHome, "AGENTS.md"), "");
    const env = {
      [AGENT_ACTS_ENV]: join(dir, "acts.jsonl"),
      FAKE_KEY: "made-up",
      LIFE_BUN: process.execPath,
      LIFE_SEND_GUARD: wrapper,
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      [SEND_FACTS_ENV]: JSON.stringify({ ownAddresses: [] }),
    };
    const hookArgs = codexHookArgsOf(
      await readCodexHooksTrust(CODEX ?? "codex", codexHome)
    );
    const free = Bun.serve({ fetch: () => new Response(), port: 0 });
    const port = free.port ?? 0;
    free.stop(true);
    let server: Awaited<ReturnType<typeof startT3Server>> | undefined;
    let client: ReturnType<typeof t3ClientOf> | undefined;
    const runtimes = t3RuntimesOf({
      ...REAL_T3_RUNTIME_DEPS,
      clientOf: (endpoint) => {
        const c = t3ClientOf(endpoint, REAL_T3_CLIENT_DEPS);
        client = c;
        // What the runtime does once T3 is up (the coordinator's wiring): claims read lineage through it.
        readT3With({
          // The runtime passes its run follower's `runId`; here, the one run the turn started on its thread.
          armedRun: async (id) =>
            (await c.projection(id)).runs
              .map((r) => (r as { id?: string }).id)
              .at(-1),
          thread: async (id) => t3ThreadRecordOf(await c.projection(id)),
        });
        return c;
      },
      defaultModel: () => "gpt-fake",
      holdTurnSession: () => true,
      noteNativeSessions: () => [],
      prepare: () =>
        Promise.resolve({
          blocked: {},
          mcpServers: toolBridgesOf(SHIM, `${life.url}/claim`),
          providerInstances: {
            codex: codexInstanceOf({
              binary: CODEX ?? "codex",
              env,
              home: codexHome,
              hookArgs,
            }),
          },
        }),
      start: async (settings) => {
        server = await startT3Server(REAL_T3_SERVER_DEPS, {
          base: join(dir, "t3"),
          files: embeddedT3FilesOf(BUILT ?? ""),
          port,
          settings,
        });
        return server;
      },
      unnotedSessions: () => [],
    });
    const rt = runtimes.runtime("codex");
    const evidence: string[] = [];
    try {
      const root = turn(1);
      const run = await rt.start(agent(root.key), `${PARENT_ASK} delegate it`);
      const end = await run.ended;
      expect(end.ok).toBe(true);
      const childClaims = life.claims.filter((c) => c.thread !== run.ref);
      // (a) T3 started the parent's bridges for the child, under the child's own thread id.
      expect(childClaims.length).toBeGreaterThan(0);
      const child = childClaims[0]?.thread ?? "";
      // (b) T3 answers the child's lineage before its first tool call; its claim is a key of its own, of the root's turn.
      expect(childClaims.some((c) => c.ok && c.door === "mcp")).toBe(true);
      const calls = life.heard.filter((h) => h.method === "tools/call");
      expect(calls.length).toBe(1);
      expect(calls[0]?.key).toMatch(/^trn_/);
      expect(calls[0]?.key).not.toBe(root.key);
      expect(calls[0]?.turnId).toBe(root.turnId);
      // The child's send was refused by the guard before it ran.
      expect(model.sendOutputs.join("\n")).toContain(
        "Life's send guard refused this"
      );
      expect(existsSync(SENT)).toBe(false);
      const lineage = (await client?.projection(child))?.thread?.lineage;
      expect(lineage).toEqual({
        parentThreadId: run.ref,
        relationshipToParent: "subagent",
      });
      // T3's own record binds the child to the root's run that made it.
      const rootRecord = t3ThreadRecordOf(
        (await client?.projection(run.ref)) ?? {
          messages: [],
          providerThreads: [],
          providerTurns: [],
          runs: [],
          subagents: [],
          turnItems: [],
        }
      );
      expect(rootRecord?.tasks.map((t) => t.childThreadId)).toEqual([child]);
      // A child of the first turn has no claim under the next one.
      expect(
        await claimT3Tools(child, "mcp", t3BridgeSecret(), (k) =>
          issueChildTurnCredential(db, k)
        )
      ).toBeUndefined();

      // (c) Stop on the root reaches the running child.
      const stopRun = await rt.start(
        agent(turn(2).key),
        `${PARENT_ASK} STOP-CASE delegate it`
      );
      const before = life.claims.length;
      for (
        let i = 0;
        i < 100 &&
        !life.claims.slice(before).some((c) => c.thread !== stopRun.ref);
        i++
      ) {
        await Bun.sleep(200);
      }
      const hung = life.claims
        .slice(before)
        .find((c) => c.thread !== stopRun.ref)?.thread;
      expect(hung).toBeDefined();
      await rt.stop(stopRun.ref);
      expect((await stopRun.ended).ok).toBe(false);
      let runs: unknown[] = [];
      for (let i = 0; i < 50; i++) {
        runs = (await client?.projection(hung ?? ""))?.runs ?? [];
        if (
          runs.every(
            (r) =>
              !["running", "preparing", "starting"].includes(
                (r as { status?: string }).status ?? ""
              )
          )
        ) {
          break;
        }
        await Bun.sleep(200);
      }
      expect(runs.length).toBeGreaterThan(0);
      expect(runs.map((r) => (r as { status?: string }).status)).not.toContain(
        "running"
      );

      // A wait that times out: the parent's turn ends, Life settles it (its credential and its children's revoked),
      // the child goes on and finishes later, and T3 wakes the parent once with the result, in a run Life never
      // started: today none of that run's or the late child's calls reach Life's tools.
      const runsOf = async (thread: string) =>
        ((await client?.projection(thread))?.runs ?? []).length;
      const until = async (isDone: () => boolean, ms: number) => {
        for (let i = 0; i < ms / 200 && !isDone(); i++) {
          await Bun.sleep(200);
        }
      };
      const late = turn(3);
      const lateRun = await rt.start(
        agent(late.key),
        `${PARENT_ASK} LATE-CASE-4000 delegate it`
      );
      expect((await lateRun.ended).ok).toBe(true);
      revokeTurnCredential(db, late.turnId);
      const lateRuns = await runsOf(lateRun.ref);
      const heardBefore = life.heard.length;
      const claimsBefore = life.claims.length;
      await until(() => model.wakes.includes("LATE-4000-TASK"), 30_000);
      await Bun.sleep(10_000);
      expect(model.wakes.filter((w) => w === "LATE-4000-TASK")).toHaveLength(1);
      expect(await runsOf(lateRun.ref)).toBe(lateRuns + 1);
      const lateCalls = life.heard
        .slice(heardBefore)
        .filter((h) => h.method === "tools/call");
      expect(lateCalls.length).toBeGreaterThan(0);
      expect(lateCalls.every((h) => h.turnId === undefined)).toBe(true);
      // T3's continuation run holds no Life authority: no claim on the parent succeeds once its turn settled.
      expect(
        life.claims
          .slice(claimsBefore)
          .some((c) => c.thread === lateRun.ref && c.ok)
      ).toBe(false);

      // The same with a Life restart (T3 restarts with it, the claims and credentials gone) while the child works.
      const restart = turn(4);
      const restartRun = await rt.start(
        agent(restart.key),
        `${PARENT_ASK} LATE-CASE-8000 delegate it`
      );
      expect((await restartRun.ended).ok).toBe(true);
      revokeAgentTurnCredentials(db, AGENT_ID);
      const restartHeard = life.heard.length;
      await server?.stop();
      await server?.exited;
      disarmT3Tools(restartRun.ref);
      expect(await rt.state(restartRun.ref)).not.toBe("running");
      await until(() => model.wakes.includes("LATE-8000-TASK"), 30_000);
      await Bun.sleep(3000);
      expect(
        model.wakes.filter((w) => w === "LATE-8000-TASK").length
      ).toBeLessThanOrEqual(1);
      expect(
        life.heard.slice(restartHeard).every((h) => h.turnId === undefined)
      ).toBe(true);
      // The restart cancelled the child; T3 continued the parent once, with that outcome and no result.
      expect(model.continuations).toEqual([
        "completed LATE-4000-TASK",
        "cancelled ",
      ]);
      evidence.push(
        `continuations ${JSON.stringify(model.continuations)}`,
        `late: wakes ${JSON.stringify(model.wakes)}, parent runs ${lateRuns}->${await runsOf(lateRun.ref)}, late calls ${JSON.stringify(lateCalls.map((h) => h.turnId ?? "refused"))}`,
        `restart: parent runs ${await runsOf(restartRun.ref)}, after-restart calls ${JSON.stringify(life.heard.slice(restartHeard).map((h) => `${h.method}:${h.turnId ?? "refused"}`))}`
      );
    } finally {
      if (process.env.LIFE_T3_EVIDENCE) {
        console.log(evidence.join("\n"));
      }
      await server?.stop();
      model.server.stop(true);
      life.server.stop(true);
    }
  },
  360_000
);
