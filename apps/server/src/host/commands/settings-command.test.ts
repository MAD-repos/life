import { afterEach, describe, expect, test as it, spyOn } from "bun:test";
import { rm } from "node:fs/promises";
import { rowsOf } from "../../core/jsonl";
import { PREFERENCE_DEFAULTS } from "../../core/preferences";
import type { Settings } from "../../core/settings";
import {
  readPreferences,
  readSettings,
  SETTINGS,
  writeSettings,
} from "../../core/settings";
import { OwnerChange } from "../../records/owner-change";
import { OWNER_CHANGES } from "../settings/owner-changes";
import { runCommander } from "./cli-output";
import { buildSettingsCommand } from "./settings-command";

const BEFORE: Settings = readSettings();
afterEach(async (): Promise<void> => {
  writeSettings(SETTINGS, BEFORE);
  await rm(OWNER_CHANGES, { force: true });
});

it("bun life settings set writes its pairs together (mail's two addresses), resets a key, and refuses the old whole-part write", async (): Promise<void> => {
  const run = (args: string[]): Promise<number> =>
    runCommander(buildSettingsCommand, args);
  const quiet = [spyOn(console, "log"), spyOn(console, "error")];
  for (const s of quiet) {
    s.mockImplementation(() => undefined);
  }
  try {
    const mail = [
      "set",
      "mail",
      JSON.stringify({ from: "life@example.com", to: "ada@example.com" }),
    ];
    // Widening what leaves the Mac needs his "Are you sure?".
    expect(await run([...mail, "--said", "mail me"])).toBe(2);
    expect(await run([...mail, "--said", "mail me", "--yes"])).toBe(0);
    expect(readSettings().mail).toStrictEqual({
      from: "life@example.com",
      to: "ada@example.com",
    });
    // Disabling mail (`disable` rule) also needs his "Are you sure?".
    expect(await run(["reset", "mail", "--said", "no mail"])).toBe(2);
    expect(await run(["reset", "mail", "--said", "no mail", "--yes"])).toBe(0);
    expect(readSettings().mail).toBeUndefined();
    // No `--said`, an odd pair, or setup's old JSON: refused, nothing written.
    expect(await run(["set", "reposFolder", "~/Code"])).toBe(2);
    expect(await run(["set", "reposFolder", "--said", "x"])).toBe(2);
    expect(await run(["set", '{"reposFolder":"~/Code"}', "--setup"])).toBe(2);
    const { mail: _, ...rest } = BEFORE;
    expect(readSettings()).toStrictEqual(rest);
  } finally {
    for (const s of quiet) {
      s.mockRestore();
    }
  }
});

it("settings-setup-allowlist: setup refuses ordinary keys before changing any pair", async (): Promise<void> => {
  const run = (args: string[]): Promise<number> =>
    runCommander(buildSettingsCommand, args);
  const quiet = spyOn(console, "error").mockImplementation(() => undefined);
  try {
    expect(await run(["set", "connector", "false", "--setup"])).toBe(2);
    expect(
      await run(["set", "sources", "[]", "connector", "false", "--setup"])
    ).toBe(2);
    expect(readSettings()).toStrictEqual(BEFORE);
  } finally {
    quiet.mockRestore();
  }
});

const CLI_OK = 0;
const CLI_REFUSED = 2;
const CLI_ASK_DAYS = 5;
const CLI_AUTO_ADD = 6;
const CLI_ALARM_MINUTES = 10;
const CLI_PROMISE_HOURS = 12;
const CLI_URGENT_HOURS = 6;
const CLI_WAKE_SETTLE = 30;
const CLI_WAKE_AGENT = 15;

const withQuietCli = async <T>(
  agent: string | undefined,
  fn: (run: (args: string[]) => Promise<number>) => Promise<T>
): Promise<T> => {
  const run = (args: string[]): Promise<number> =>
    runCommander(buildSettingsCommand, args);
  const logSpy = spyOn(console, "log").mockImplementation(() => undefined);
  const errSpy = spyOn(console, "error").mockImplementation(() => undefined);
  const writeSpy = spyOn(process.stderr, "write").mockImplementation(
    () => true
  );
  const prevAgent = Bun.env.LIFE_AGENT_SERVICE_AGENT;
  Bun.env.LIFE_AGENT_SERVICE_AGENT = agent ?? "";
  try {
    return await fn(run);
  } finally {
    Bun.env.LIFE_AGENT_SERVICE_AGENT = prevAgent ?? "";
    logSpy.mockRestore();
    errSpy.mockRestore();
    writeSpy.mockRestore();
  }
};

describe("bun life settings messaging", (): void => {
  it("settings-cli-messaging: accepts messaging switches and confirmed Draft my replies from owner terminal", async (): Promise<void> => {
    await withQuietCli(undefined, async (run): Promise<void> => {
      expect(
        await run([
          "set",
          "messaging.readReceipts",
          '{"whatsapp":true}',
          "messaging.typing",
          '{"whatsapp":true}',
          "--said",
          "turn on WhatsApp signals",
        ])
      ).toBe(CLI_OK);
      expect(readSettings().messaging.readReceipts).toStrictEqual({
        whatsapp: true,
      });
      expect(readSettings().messaging.typing).toStrictEqual({ whatsapp: true });
      expect(
        await run([
          "set",
          "messaging.agentReplies",
          "true",
          "--said",
          "draft my replies",
        ])
      ).toBe(CLI_REFUSED);
      expect(
        await run([
          "set",
          "messaging.agentReplies",
          "true",
          "--said",
          "draft my replies",
          "--yes",
        ])
      ).toBe(CLI_OK);
      expect(readSettings().messaging.agentReplies).toBe(true);
    });
  });
});

describe("bun life settings pacing", (): void => {
  it("settings-cli-pacing: accepts all 7 pacing preferences from owner terminal", async (): Promise<void> => {
    await withQuietCli(undefined, async (run): Promise<void> => {
      expect(
        await run([
          "set",
          "preferences.askWithinDays",
          String(CLI_ASK_DAYS),
          "preferences.autoAddDaily",
          String(CLI_AUTO_ADD),
          "preferences.calendarReminderMinutes",
          String(CLI_ALARM_MINUTES),
          "preferences.minInterruptImpact",
          "high",
          "preferences.ownPromiseWaitHours",
          String(CLI_PROMISE_HOURS),
          "preferences.urgentWithinHours",
          String(CLI_URGENT_HOURS),
          "preferences.wakeSettleSeconds",
          String(CLI_WAKE_SETTLE),
          "--said",
          "update all seven pacing preferences",
        ])
      ).toBe(CLI_OK);
      expect(readPreferences()).toStrictEqual({
        askWithinDays: CLI_ASK_DAYS,
        autoAddDaily: CLI_AUTO_ADD,
        calendarReminderMinutes: CLI_ALARM_MINUTES,
        minInterruptImpact: "high",
        ownPromiseWaitHours: CLI_PROMISE_HOURS,
        urgentWithinHours: CLI_URGENT_HOURS,
        wakeSettleSeconds: CLI_WAKE_SETTLE,
      });
    });
  });
});

describe("bun life settings for registered agents", (): void => {
  it("settings-cli-agents-allowed: allows registered agents with --said to change, reset, and narrow settings", async (): Promise<void> => {
    await withQuietCli(undefined, async (run): Promise<void> => {
      expect(
        await run([
          "set",
          "messaging.agentReplies",
          "true",
          "--said",
          "draft my replies",
          "--yes",
        ])
      ).toBe(CLI_OK);
    });
    await withQuietCli("agt_test", async (run): Promise<void> => {
      expect(
        await run([
          "set",
          "preferences.wakeSettleSeconds",
          String(CLI_WAKE_AGENT),
          "--said",
          "set wake delay to 15 seconds",
        ])
      ).toBe(CLI_OK);
      expect(readPreferences().wakeSettleSeconds).toBe(CLI_WAKE_AGENT);
      expect(rowsOf(OWNER_CHANGES, OwnerChange).at(-1)).toMatchObject({
        act: "setting",
        allowedBy: "set wake delay to 15 seconds",
        from: "agent",
        ref: "preferences.wakeSettleSeconds",
        what: "preferences.wakeSettleSeconds set to 15 (was 60)",
      });
      expect(
        await run([
          "reset",
          "preferences.wakeSettleSeconds",
          "--said",
          "reset wake delay",
        ])
      ).toBe(CLI_OK);
      expect(readPreferences().wakeSettleSeconds).toBe(
        PREFERENCE_DEFAULTS.wakeSettleSeconds
      );
      expect(
        await run([
          "set",
          "messaging.agentReplies",
          "false",
          "--said",
          "stop drafting replies",
        ])
      ).toBe(CLI_OK);
      expect(readSettings().messaging.agentReplies).toBe(false);
    });
  });
});

describe("bun life settings refused for registered agents", (): void => {
  it("settings-cli-agents-refused: refuses blank --said, --setup, --yes, and unconfirmed leaves widening for agents", async (): Promise<void> => {
    await withQuietCli("agt_test", async (run): Promise<void> => {
      expect(
        await run(["set", "preferences.askWithinDays", "2", "--said", "   "])
      ).toBe(CLI_REFUSED);
      expect(await run(["set", "engine", "openrouter", "--setup"])).toBe(
        CLI_REFUSED
      );
      expect(
        await run([
          "set",
          "messaging.agentReplies",
          "true",
          "--said",
          "draft my replies",
        ])
      ).toBe(CLI_REFUSED);
      expect(
        await run([
          "set",
          "messaging.agentReplies",
          "true",
          "--said",
          "draft my replies",
          "--yes",
        ])
      ).toBe(CLI_REFUSED);
      expect(await run(["reset", "mail", "--said", "stop mail", "--yes"])).toBe(
        CLI_REFUSED
      );
      expect(readSettings().messaging.agentReplies).toBe(false);
    });
  });
});
