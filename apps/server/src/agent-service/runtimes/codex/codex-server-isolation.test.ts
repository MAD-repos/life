import { describe, expect, it } from "bun:test";
import { fakeCodex } from "../../test-support/codex-app-fixture";
import { TEST_LAUNCH_WITHIN_MS } from "../../test-support/test-launch";
import { codexServerOf } from "./codex-server";

const warm = 100;
// The fake server never replies to "lost". Only this request needs a short deadline.
const deadline = 25;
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
