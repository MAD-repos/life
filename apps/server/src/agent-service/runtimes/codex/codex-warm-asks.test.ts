import { describe, expect, it, spyOn } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HOME } from "../../../core/platform";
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
  instructions?: () => string
): Promise<{
  startup: string;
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
      mac: true,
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
        ...(instructions ? { inForce: instructions() } : {}),
        agentToolConnection: { ...main.agentToolConnection, key },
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
  await runtime.warmMain?.();
  const startup = await readFile(logFile, "utf8");
  await Promise.all([runtime.keep(main, ref), ask(active)]);
  await runtime.warmMain?.(ref);
  return {
    startup,
    ask,
    close: (): Promise<void> => runtime.stop(ref),
    change: (key: string): void => {
      active = key;
    },
  };
};
const count = (log: string, method: string): number =>
  log.split(JSON.stringify(method)).length - 1;
describe("priority changes", () => {
  it("delivers changed priorities on a warm turn without a lookup", async () => {
    let priority = "Group delivery updates tonight.";
    const f = await fixture(() => priority);
    try {
      priority = "Tell me immediately about delays today.";
      f.change("trn_second");
      await f.ask("trn_second");
      const log = await readFile(logFile, "utf8");
      const turns = log
        .split("\n")
        .filter((line) => line.includes('"turn/start"'));
      expect(count(log, "thread/resume")).toBe(1);
      expect(turns).toHaveLength(2);
      expect(turns[0]).toContain("Group delivery updates tonight.");
      expect(turns[1]).toContain(priority);
      expect(turns[1]).not.toContain("Group delivery updates tonight.");
    } finally {
      await f.close();
    }
  });
});

describe("managed Mac asks", () => {
  it("passes personal servers to Codex on a managed resume", async () => {
    const home = join(HOME, ".codex");
    const file = join(home, "config.toml");
    await mkdir(home, { recursive: true });
    await writeFile(file, 'mcp_servers.personal.command = "test"', {
      flag: "wx",
    });
    try {
      const f = await fixture();
      try {
        const log = await readFile(logFile, "utf8");
        const resume = log
          .split("\n")
          .find((line) => line.includes('"thread/resume"'));
        expect(resume).toContain('"personal":{"command":"test"}');
      } finally {
        await f.close();
      }
    } finally {
      await rm(file);
    }
  });
  it("keeps the existing thread subscribed and reloads only when it is alone", async () => {
    const f = await fixture();
    const marker = join(fakeDir, "other-loaded");
    try {
      const { startup } = f;
      expect(count(startup, "initialize")).toBe(1);
      expect(startup).not.toContain("thread/");
      expect(startup).not.toContain("turn/start");
      expect(count(await readFile(logFile, "utf8"), "initialize")).toBe(1);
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

describe("cancellation during Codex reload", () => {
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

describe("warm spending checks", () => {
  it("charges each turn with the same credential as its tools", async () => {
    const request = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({}));
    try {
      const f = await fixture();
      try {
        f.change("trn_second");
        await f.ask("trn_second");
        const seen = request.mock.calls.map(([, init]) =>
          new Headers(init?.headers).get("authorization")
        );
        expect(seen).toStrictEqual(["Bearer trn_first", "Bearer trn_second"]);
      } finally {
        await f.close();
      }
    } finally {
      request.mockRestore();
    }
  });
});
