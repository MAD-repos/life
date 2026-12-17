import "../../test-data/only-in-tests";
import { afterAll, beforeAll, setDefaultTimeout } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Agent } from "../runtimes/contract";
import { agentToolConnectionOf } from "../runtimes/session-tool-credentials";
import { runtimeFakeProgram, runtimeFakeShell } from "./runtime-fakes";
import { TEST_RUNTIME_TIMEOUT_MS } from "./test-launch";

setDefaultTimeout(TEST_RUNTIME_TIMEOUT_MS);

const agent: Agent = {
  power: "full",
  agentToolConnection: agentToolConnectionOf("agt_0123456789ab"),
  effort: "low",
  folder: tmpdir(),
  id: "agt_0123456789ab",
  model: "gpt-5.4",
  rules: "Follow the brief.",
  title: "Agent: Test",
};

const shellWas = process.env.SHELL;

const fakeDir = mkdtempSync(join(tmpdir(), "life-codex-app-"));
const logFile = join(fakeDir, "rpc.jsonl");
beforeAll(() => {
  writeFileSync(logFile, "");
  process.env.SHELL = runtimeFakeShell(
    'CODEX_API_KEY=sk-codex OPENAI_API_KEY=sk-openai LIFE_TEST_LOGIN=ok exec sh -c "$2"'
  );
});

// Fake codex app-server script run by Bun: records every incoming JSON-RPC message + LIFE_AGENT_SERVICE_AGENT and replies.
const fakeCodex = runtimeFakeProgram(
  `
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
const dir = process.env.TEST_CODEX_RUNTIME_DIR;
if (process.argv[2] === "login") {
  const isOut = existsSync(join(dir, "signed-out"));
  console.log(isOut ? "Not logged in" : "Logged in using ChatGPT");
  process.exit(isOut ? 1 : 0);
}
const log = join(dir, "rpc.jsonl");
let loaded;
let threadCounter = 0;
let turnCounter = 0;
let cumInput = 0;
let cumCached = 0;
let cumOutput = 0;
let cumReasoning = 0;
let activeTurn = null;
let buffer = "";
process.stdin.setEncoding("utf8");
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
// Its input's end is Life closing it: a test waits on this line, never on a clock.
process.stdin.on("end", () => existsSync(log) && appendFileSync(log, JSON.stringify({ agent: process.env.LIFE_AGENT_SERVICE_AGENT, msg: { method: "<end>" } }) + "\\n"));
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    appendFileSync(log, JSON.stringify({ agent: process.env.LIFE_AGENT_SERVICE_AGENT, argv: process.argv.slice(2), msg }) + "\\n");
    const home = process.env.CODEX_HOME;
    if(home?.includes("codex-main-runs")){
      const config = join(home, "config.toml");
      if(msg.method==="thread/resume" || msg.method==="config/mcpServer/reload"){
        const contents = readFileSync(config,"utf8");
        const key = ["trn_first","trn_second","trn_third"].find(k => contents.split("Bearer "+k).length===3);
        appendFileSync(log, JSON.stringify({ key, mode: statSync(config).mode & 511, pid:process.pid })+"\\n");
      } else if(msg.method==="turn/start" && existsSync(config)){throw Error("unexpected config");}
    }
    if (msg.method === "thread/loaded/list") {
      send({id:msg.id,result:{data:existsSync(join(dir,"other-loaded"))?[loaded,"helper"]:[loaded],nextCursor:null}});
    } else if(msg.method==="config/mcpServer/reload"){
      if(existsSync(join(dir,"stall-reload"))) continue;
      send({id:msg.id,result:{}});
    } else if (msg.method === "initialize") {
      send({ id: msg.id, result: { userAgent: "fake-codex/1" } });
    } else if (msg.method === "thread/start") {
      threadCounter += 1;
      const started = { id: msg.id, result: { thread: { id: "thr_" + threadCounter } } };
      if (msg.params?.slow) {
        setTimeout(() => send(started), 60);
        continue;
      }
      send(started);
    } else if (msg.method === "thread/resume") {
      loaded=msg.params.threadId;
      if (msg.params.threadId === "busy") {
        send({ id: msg.id, error: { message: "thread busy already has an active writer" } });
        continue;
      }
      if (existsSync(join(dir, "resume-replays-none"))) {
        send({ id: msg.id, result: { thread: { id: msg.params.threadId } } });
        continue;
      }
      // Simulate lifetime cumulative thread totals replayed from rollout during thread/resume.
      cumInput = 1000;
      cumCached = 200;
      cumOutput = 100;
      cumReasoning = 20;
      send({ method: "thread/tokenUsage/updated", params: { threadId: msg.params.threadId, tokenUsage: { last: { cachedInputTokens: 200, cacheWriteInputTokens: 0, inputTokens: 1000, outputTokens: 100, reasoningOutputTokens: 20, totalTokens: 1100 }, modelContextWindow: 200000, total: { cachedInputTokens: cumCached, cacheWriteInputTokens: 0, inputTokens: cumInput, outputTokens: cumOutput, reasoningOutputTokens: cumReasoning, totalTokens: cumInput + cumOutput } }, turnId: "prev_turn" } });
      send({ id: msg.id, result: { thread: { id: msg.params.threadId } } });
    } else if (msg.method === "turn/start") {
      turnCounter += 1;
      const turnId = "turn_" + turnCounter;
      const text = msg.params.input?.[0]?.text ?? "";
      if (text.includes("[early-invalid]")) {
        const threadId = msg.params.threadId;
        activeTurn = { threadId, turnId };
        for (let n = 0; n < 5; n++) {
          const item = { id: "bad"+n, type: "mcpToolCall", server: "agent_service", tool: "read_note", status: "failed", result: { content: [{type:"text", text:"Input validation error: Invalid arguments for tool read_note: id: Invalid input"}] } };
          send({ method: "item/completed", params: {item, threadId, turnId} });
        }
        send({ id: msg.id, result: { turn: { id: turnId } } });
        continue;
      }
      if (text.includes("[stale]")) {
        const threadId = msg.params.threadId;
        send({ method: "turn/completed", params: { threadId, turn: { id: "old", status: "completed" } } });
        send({ id: msg.id, result: { turn: { id: turnId } } });
        send({ method: "item/agentMessage/delta", params: { delta: "old", threadId, turnId: "old" } });
        send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error: { message: "current" } } } });
        continue;
      }
      if (text.includes("[slow-start]")) {
        activeTurn = { threadId: msg.params.threadId, turnId };
        setTimeout(() => {
          send({ id: msg.id, result: { turn: { id: turnId, status: "inProgress" } } });
        }, 40);
        continue;
      }
      send({ id: msg.id, result: { turn: { id: turnId, status: "inProgress" } } });
      if (text.includes("[hang]")) {
        activeTurn = { noReply: text.includes("[no-reply]"), threadId: msg.params.threadId, turnId };
        send({ method: "item/agentMessage/delta", params: { delta: "working...", itemId: "i1", threadId: msg.params.threadId, turnId } });
        continue;
      }
      if (text.includes("[fail]")) {
        send({ method: "turn/completed", params: { threadId: msg.params.threadId, turn: { error: { message: "provider down" }, id: turnId, status: "failed" } } });
        continue;
      }
      // OpenAI/Codex token semantics: inputTokens (60) includes cachedInputTokens (10); outputTokens (8) includes reasoningOutputTokens (3).
      cumInput += 60;
      cumCached += 10;
      cumOutput += 8;
      cumReasoning += 3;
      send({ method: "item/started", params: { item: { arguments: { query: "coffee" }, id: "mcp_1", server: "life_connector", tool: "search", type: "mcpToolCall" }, threadId: msg.params.threadId, turnId } });
      send({ method: "item/completed", params: { item: { arguments: { query: "coffee" }, id: "mcp_1", server: "life_connector", status: "completed", tool: "search", type: "mcpToolCall" }, threadId: msg.params.threadId, turnId } });
      send({ method: "item/agentMessage/delta", params: { delta: "codex:" + text, itemId: "i1", threadId: msg.params.threadId, turnId } });
      send({ method: "thread/tokenUsage/updated", params: { threadId: msg.params.threadId, tokenUsage: { last: { cachedInputTokens: 10, cacheWriteInputTokens: 0, inputTokens: 60, outputTokens: 8, reasoningOutputTokens: 3, totalTokens: 68 }, modelContextWindow: 200000, total: { cachedInputTokens: cumCached, cacheWriteInputTokens: 0, inputTokens: cumInput, outputTokens: cumOutput, reasoningOutputTokens: cumReasoning, totalTokens: cumInput + cumOutput } }, turnId } });
      send({ method: "turn/completed", params: { threadId: msg.params.threadId, turn: { error: null, id: turnId, status: "completed" } } });
    } else if (msg.method === "thread/compact/start") {
      send({ id: msg.id, result: {} });
      const t = { threadId: msg.params.threadId, turnId: "compact_" + msg.params.threadId };
      if (existsSync(join(dir, "compact-hangs"))) continue;
      if (existsSync(join(dir, "compact-fails"))) {
        send({ method: "turn/completed", params: { threadId: t.threadId, turn: { error: { message: "Test: compaction failed" }, id: t.turnId, status: "failed" } } });
        continue;
      }
      send({ method: "turn/started", params: { threadId: t.threadId, turn: { id: t.turnId, status: "inProgress" } } });
      send({ method: "item/completed", params: { item: { id: "c1", type: "contextCompaction" }, ...t } });
      // Its summary's tokens, on the thread's running total as any turn's.
      if (!existsSync(join(dir, "compact-spends-none"))) {
        cumInput += 500;
        cumOutput += 40;
      }
      send({ method: "thread/tokenUsage/updated", params: { threadId: t.threadId, tokenUsage: { total: { cachedInputTokens: cumCached, cacheWriteInputTokens: 0, inputTokens: cumInput, outputTokens: cumOutput, reasoningOutputTokens: cumReasoning, totalTokens: cumInput + cumOutput } }, turnId: t.turnId } });
      send({ method: "turn/completed", params: { threadId: t.threadId, turn: { error: null, id: t.turnId, status: "completed" } } });
    } else if (msg.method === "turn/steer") {
      send({ id: msg.id, result: {} });
    } else if (msg.method === "thread/unsubscribe") {
      send({ id: msg.id, result: { status: "unsubscribed" } });
    } else if (msg.method === "turn/interrupt") {
      if (!activeTurn?.noReply) send({ id: msg.id, result: {} });
      if (activeTurn && activeTurn.turnId === msg.params.turnId) {
        const t = activeTurn;
        activeTurn = null;
        send({ method: "turn/completed", params: { threadId: t.threadId, turn: { error: null, id: t.turnId, status: "interrupted" } } });
      }
    }
  }
});
`,
  { TEST_CODEX_RUNTIME_DIR: fakeDir }
);

afterAll(() => {
  process.env.SHELL = shellWas;
  rmSync(fakeDir, { force: true, recursive: true });
});

export { agent, fakeCodex, fakeDir, logFile };
