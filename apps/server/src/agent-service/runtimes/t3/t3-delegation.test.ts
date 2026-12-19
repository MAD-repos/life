import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { embeddedT3Dir } from "../../../core/platform";
import type { Agent } from "../contract";
import { REAL_T3_CLIENT_DEPS, t3ClientOf } from "./t3-client";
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
import { claimT3Tools, readT3LineageWith } from "./t3-tool-claims";

// Native delegation, end to end: the real embedded T3 a build made (`LIFE_EMBEDDED_T3_DIR`), real Codex against a
// made-up model endpoint, Life's real tool bridge (`t3-tool-shim.ts`) and claims. A Life turn's thread calls T3's
// `delegate_task`; T3 starts the child thread with the parent's tool bridges under the child's own thread id; the
// child's bridge claims by lineage read through T3 and gets the root turn's credential, and the child's Life tool
// call reaches Life's door under it. Then Stop on the root stops the running child. Skipped where a built server or
// Codex is missing (the hosted runners).

const CODEX = Bun.which("codex");
const BUILT = embeddedT3Dir();
const SHIM = join(import.meta.dir, "t3-tool-shim.ts");
const dir = mkdtempSync(join(tmpdir(), "life-t3-delegation-"));
afterAll(() => {
  readT3LineageWith(undefined);
  rmSync(dir, { force: true, recursive: true });
});

const ROOT_KEY = "trn_test_delegation_root";
const PARENT_ASK = "PARENT-ASK-7Q";
const CHILD_TASK = "CHILD-TASK-7Q";
const HANG_TASK = "HANG-TASK-7Q";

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
      if (input.at(-1)?.type === "function_call_output") {
        return text("done");
      }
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
      if (raw.includes(CHILD_TASK) && !raw.includes(PARENT_ASK)) {
        return call({
          arguments: { note: "from the child" },
          suffix: "life_probe",
        });
      }
      if (raw.includes(PARENT_ASK)) {
        const task = raw.includes("STOP-CASE") ? HANG_TASK : CHILD_TASK;
        return call({
          arguments: { mode: "wait", task, title: "Child", timeoutMs: 60_000 },
          suffix: "delegate_task",
        });
      }
      return text("ok");
    },
    idleTimeout: 255,
    port: 0,
  });
  return { offered, server, url: `http://127.0.0.1:${server.port}` };
}

interface Heard {
  authorization: string | null;
  method: string;
}

/** Life's side, made up: the claim door (the real claims) and an agent tool door with one tool, `life_probe`. */
function fakeLife() {
  const claims: { door: string; ok: boolean; thread: string }[] = [];
  const heard: Heard[] = [];
  const server = Bun.serve({
    async fetch(req): Promise<Response> {
      const path = new URL(req.url).pathname;
      if (path === "/claim") {
        const b = await req.json();
        const c = await claimT3Tools(b.thread, b.door, b.secret);
        claims.push({ door: b.door, ok: c !== undefined, thread: b.thread });
        return c
          ? Response.json({
              key: c.key,
              url: `http://127.0.0.1:${server.port}/mcp`,
            })
          : new Response("unauthorized", { status: 401 });
      }
      const m = await req.json();
      heard.push({
        authorization: req.headers.get("authorization"),
        method: m.method,
      });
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

const agent = (): Agent => ({
  agentToolConnection: { key: ROOT_KEY, url: "http://127.0.0.1:1/mcp" },
  effort: null,
  folder: join(dir, "work"),
  id: "agt_test_delegation",
  inForce: "",
  isMainSession: false,
  model: null,
  power: "full",
  rules: "You are a made-up agent.",
  title: "Delegating agent",
});

test.skipIf(!(BUILT && CODEX))(
  "a delegated child's Life tool call goes under its root turn's credential, and Stop on the root stops the child",
  async () => {
    const model = fakeModel();
    const life = fakeLife();
    mkdirSync(join(dir, "work"), { recursive: true });
    const codexHome = join(dir, "codex-home");
    mkdirSync(codexHome, { recursive: true });
    writeFileSync(
      join(codexHome, "config.toml"),
      `model = "gpt-fake"\nmodel_provider = "fake"\n[model_providers.fake]\nname = "fake"\nbase_url = "${model.url}/v1"\nenv_key = "FAKE_KEY"\nwire_api = "responses"\n`
    );
    writeFileSync(join(codexHome, "AGENTS.md"), "");
    const env = {
      FAKE_KEY: "made-up",
      PATH: process.env.PATH ?? "/usr/bin:/bin",
    };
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
        readT3LineageWith(
          async (id) => (await c.projection(id)).thread?.lineage
        );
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
              hookArgs: "",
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
    try {
      const run = await rt.start(agent(), `${PARENT_ASK} delegate it`);
      const end = await run.ended;
      expect(end.ok).toBe(true);
      const childClaims = life.claims.filter((c) => c.thread !== run.ref);
      // (a) T3 started the parent's bridges for the child, under the child's own thread id.
      expect(childClaims.length).toBeGreaterThan(0);
      const child = childClaims[0]?.thread ?? "";
      // (b) T3 answers the child's lineage before its first tool call; its claim is the root's turn.
      expect(childClaims.some((c) => c.ok && c.door === "mcp")).toBe(true);
      const calls = life.heard.filter((h) => h.method === "tools/call");
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every((h) => h.authorization === `Bearer ${ROOT_KEY}`)).toBe(
        true
      );
      const lineage = (await client?.projection(child))?.thread?.lineage;
      expect(lineage).toEqual({
        parentThreadId: run.ref,
        relationshipToParent: "subagent",
      });

      // (c) Stop on the root reaches the running child.
      const stopRun = await rt.start(
        agent(),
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
    } finally {
      await server?.stop();
      model.server.stop(true);
      life.server.stop(true);
    }
  },
  240_000
);
