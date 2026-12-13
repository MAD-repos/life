import { describe, expect, it } from "bun:test";
import { setSettings, settings } from "../../core/settings";
import type { CodexReadiness } from "../../models/runtime-auth";
import { integrationsNow } from "./integrations";

const isCodexAgentReqDone = async (
  readiness: CodexReadiness
): Promise<boolean | undefined> => {
  const rows = await integrationsNow(new Date("2026-12-14T00:00:00.000Z"), {
    readCodexAgentReadiness: (): Promise<CodexReadiness> =>
      Promise.resolve(readiness),
  });
  const ai = rows.find((row) => row.id === "ai");
  const req = ai?.requirements.find(
    (item) => item.kind === "sign_in" && item.with === "codexAgentService"
  );
  return req?.done;
};

describe("integrationsNow verified Codex agent readiness", (): void => {
  it("marks codexAgentService undone on untrusted_cli and done once signed in", async (): Promise<void> => {
    const prev = settings().agentService;
    setSettings({
      agentService: { ...prev, defaultRuntime: "codex", off: false },
    });
    try {
      const untrusted = await isCodexAgentReqDone({
        failure: "untrusted_cli",
        installed: true,
        message: "signature invalid",
        signedIn: false,
        trusted: false,
        verified: false,
      });
      const ready = await isCodexAgentReqDone({
        installed: true,
        signedIn: true,
        trusted: true,
        verified: true,
      });
      expect([untrusted, ready]).toStrictEqual([false, true]);
    } finally {
      setSettings({ agentService: prev ?? {} });
    }
  });
});
