import { describe, expect, it } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isMac } from "../../../core/platform";
import { untilAnswers } from "../../../core/proc";
import {
  agent,
  fakeCodex,
  fakeDir,
  logFile,
} from "../../test-support/codex-app-fixture";
import { TEST_LAUNCH_WITHIN_MS } from "../../test-support/test-launch";
import { PrePromptCancelled } from "../contract";
import { codexAppRuntime } from "./codex-app-runtime";

const ref = "existing_main";
const CLAIMS = 3;
const fixture = async (
  url = agent.agentToolConnection.url
): Promise<{
  ask: (key: string, signal?: AbortSignal) => Promise<void>;
  change: (key: string) => void;
  close: () => Promise<void>;
}> => {
  await writeFile(logFile, "");
  const runtime = codexAppRuntime(
    true,
    TEST_LAUNCH_WITHIN_MS,
    TEST_LAUNCH_WITHIN_MS,
    {
      readCodexHooksTrust: async () => ({}),
      readProgram: () => fakeCodex,
    }
  );
  const main = { ...agent, isMainSession: true };
  let active = "trn_first";
  const ask = async (key: string, signal?: AbortSignal): Promise<void> => {
    const run = await runtime.talk(
      {
        ...main,
        agentToolConnection: { url, key },
        hasTurnGrant: () => key === active,
      },
      ref,
      "hey",
      () => undefined,
      signal
    );
    if (run.ref !== ref || !(await run.ended).ok) {
      throw new Error("Ask lost the original thread");
    }
  };
  await Promise.all([runtime.keep(main, ref), ask(active)]);
  return {
    ask,
    close: (): Promise<void> => runtime.stop(ref),
    change: (key: string): void => {
      active = key;
    },
  };
};
const count = (log: string, method: string): number =>
  log.split(JSON.stringify(method)).length - 1;
describe.skipIf(!isMac)("managed Mac asks", () => {
  it("keeps the existing thread subscribed and reloads only when it is alone", async () => {
    const f = await fixture();
    const marker = join(fakeDir, "other-loaded");
    try {
      f.change("trn_second");
      await f.ask("trn_second");
      await writeFile(marker, "");
      f.change("trn_third");
      await f.ask("trn_third");
      const log = await readFile(logFile, "utf8");
      expect(count(log, "thread/resume")).toBe(2);
      expect(count(log, "thread/start")).toBe(0);
      expect(count(log, "config/mcpServer/reload")).toBe(1);
      expect(count(log, "turn/start")).toBe(CLAIMS);
      expect(log).not.toContain("Bearer");
      for (const key of ["trn_first", "trn_second", "trn_third"]) {
        expect(count(log, key)).toBe(1);
      }
      expect(log.match(/"mode":384/gu)).toHaveLength(CLAIMS);
    } finally {
      await rm(marker, { force: true });
      await f.close();
    }
  });
  it("refuses a second claim before revocation without dispatching a prompt", async () => {
    const f = await fixture();
    try {
      await expect(f.ask("trn_second")).rejects.toThrow(PrePromptCancelled);
      const log = await readFile(logFile, "utf8");
      expect(count(log, "turn/start")).toBe(1);
      expect(count(log, "config/mcpServer/reload")).toBe(0);
    } finally {
      await f.close();
    }
  });
});

describe.skipIf(!isMac)("cancellation during Codex reload", () => {
  it("drops the interrupted connection and does not prompt twice", async () => {
    const f = await fixture();
    const marker = join(fakeDir, "stall-reload");
    try {
      await writeFile(marker, "");
      const controller = new AbortController();
      f.change("trn_second");
      const ask = f.ask("trn_second", controller.signal);
      await untilAnswers(
        async () =>
          (await readFile(logFile, "utf8")).includes(
            "config/mcpServer/reload"
          ) || undefined,
        "reload",
        TEST_LAUNCH_WITHIN_MS,
        10
      );
      controller.abort();
      await expect(ask).rejects.toThrow(PrePromptCancelled);
      f.change("trn_third");
      await f.ask("trn_third");
      const log = await readFile(logFile, "utf8");
      expect(count(log, "turn/start")).toBe(2);
      expect(count(log, "thread/resume")).toBe(2);
    } finally {
      await rm(marker, { force: true });
      await f.close();
    }
  });
});

describe.skipIf(!isMac)("warm spending checks", () => {
  it("charges each turn with the same credential as its tools", async () => {
    const seen: string[] = [];
    const listener = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req: Request): Response {
        seen.push(req.headers.get("authorization") ?? "");
        return Response.json({});
      },
    });
    try {
      const f = await fixture(
        `http://127.0.0.1:${listener.port}/mcp/${agent.id}`
      );
      try {
        f.change("trn_second");
        await f.ask("trn_second");
        await untilAnswers(
          async () => seen.length === 2 || undefined,
          "two spending checks",
          TEST_LAUNCH_WITHIN_MS,
          10
        );
        expect(seen).toStrictEqual(["Bearer trn_first", "Bearer trn_second"]);
      } finally {
        await f.close();
      }
    } finally {
      listener.stop(true);
    }
  });
});
