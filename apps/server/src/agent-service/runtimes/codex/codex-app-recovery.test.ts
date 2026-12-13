import { describe, expect, it } from "bun:test";
import { agent, fakeCodex } from "../../test-support/codex-app-fixture";
import { TEST_LAUNCH_WITHIN_MS } from "../../test-support/test-launch";
import type { Update } from "../contract";
import { SessionLive } from "../contract";
import { codexAppRuntime } from "./codex-app-runtime";
import { codexServerOf } from "./codex-server";

const warm = 100;
const fixture: () => ReturnType<typeof codexAppRuntime> = (): ReturnType<
  typeof codexAppRuntime
> =>
  codexAppRuntime(false, TEST_LAUNCH_WITHIN_MS, warm, {
    readProgram: () => fakeCodex,
  });
const deadline = 1000;
describe("codex recovery", () => {
  it("codex-interrupt-no-reply: a completed cancellation releases the caller even without an RPC reply", async () => {
    const rt = fixture();
    const first = await rt.start(agent, "[hang] [no-reply]");
    await first.begun;
    const cancelled = rt.cancel(first.ref);
    expect(await first.ended).toMatchObject({ why: "cancelled" });
    await cancelled;
    await rt.stop(first.ref);
  });

  it("codex-stale-completion: only the current turn can emit words or settle it, even before start replies", async () => {
    const rt = fixture();
    const updates: Update[] = [];
    const run = await rt.talk(agent, "prior", "[stale]", (u) => {
      updates.push(u);
    });
    expect(await run.ended).toMatchObject({ ok: false, why: "current" });
    expect(updates.filter((u) => u.kind === "words")).toStrictEqual([]);
    await rt.stop(run.ref);
  });

  it("codex-early-stop: invalid tools before the start reply interrupt the named turn", async () => {
    const rt = fixture();
    const run = await rt.start(agent, "[early-invalid]");
    expect(await run.ended).toMatchObject({
      ok: false,
      why: "mcp__agent_service__read_note was called wrong 5 times",
    });
    await rt.stop(run.ref);
  });

  it("codex-writer-busy: the agent service retains a wake while the previous writer releases the thread", async () => {
    const rt = fixture();
    await expect(rt.send(agent, "busy", "wake")).rejects.toBeInstanceOf(
      SessionLive
    );
  });
});

describe("codex isolation", () => {
  it("codex-rpc-deadline: a lost reply retires the server without disconnecting peers", async () => {
    const get = codexServerOf(
      () => Promise.resolve({ command: [fakeCodex, "app-server"], env: {} }),
      () => ({}),
      warm,
      TEST_LAUNCH_WITHIN_MS
    );
    const server = await get();
    server.subscribe("peer", {
      onExit: () => undefined,
      onNotice: () => undefined,
    });
    await expect(server.request("lost", {}, deadline)).rejects.toThrow(
      "did not answer"
    );
    expect(await server.request("thread/start")).toMatchObject({
      thread: { id: "thr_1" },
    });
    server.release("peer");
    const replacement = await get();
    expect(replacement).not.toBe(server);
    await replacement.request("thread/start");
  });
});
