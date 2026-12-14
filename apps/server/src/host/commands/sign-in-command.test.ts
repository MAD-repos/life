import { describe, expect, it, spyOn } from "bun:test";
import { runCommander } from "./cli-output";
import type { ManagedCodexAuth } from "./sign-in-command";
import { buildSignInCommand } from "./sign-in-command";

interface CapturedRun {
  code: number;
  err: string[];
  out: string[];
}

const splitLines = (chunks: string[]): string[] =>
  chunks
    .join("")
    .split("\n")
    .filter((line) => line.length > 0);

const runCodexCli = async (
  args: string[],
  auth: ManagedCodexAuth,
  signal?: AbortSignal
): Promise<CapturedRun> => {
  const outChunks: string[] = [];
  const errChunks: string[] = [];
  const outSpy = spyOn(process.stdout, "write").mockImplementation((chunk) => {
    outChunks.push(String(chunk));
    return true;
  });
  const errSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
    errChunks.push(String(chunk));
    return true;
  });
  try {
    const code = await runCommander(
      (slot) => buildSignInCommand(slot, auth, signal),
      args
    );
    return {
      code,
      err: splitLines(errChunks),
      out: splitLines(outChunks),
    };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
};

describe("sign-in codex install and login", (): void => {
  it("installs managed Codex before running sign-in and streams stage lines", async (): Promise<void> => {
    const order: string[] = [];
    const result = await runCodexCli(["codex"], {
      ensureManagedCodex: async (): Promise<string> => {
        await Bun.sleep(0);
        order.push("ensure");
        return "/tmp/life/codex/1.0.0/codex";
      },
      signInCodex: async (): Promise<number> => {
        await Bun.sleep(0);
        order.push("login");
        return 0;
      },
    });
    expect(result).toStrictEqual({
      code: 0,
      err: [],
      out: ["installing", "signing-in"],
    });
    expect(order).toStrictEqual(["ensure", "login"]);
  });

  it("stops before login and surfaces the error when install fails", async (): Promise<void> => {
    let hasLoggedIn = false;
    const result = await runCodexCli(["codex"], {
      ensureManagedCodex: async (): Promise<string> => {
        await Bun.sleep(0);
        throw new Error("download refused");
      },
      signInCodex: async (): Promise<number> => {
        await Bun.sleep(0);
        hasLoggedIn = true;
        return 0;
      },
    });
    expect(result).toStrictEqual({
      code: 1,
      err: ["download refused"],
      out: ["installing"],
    });
    expect(hasLoggedIn).toBe(false);
  });
});

describe("sign-in codex management", (): void => {
  it("supports install, update and remove subcommands", async (): Promise<void> => {
    let isRemoved = false;
    const auth: ManagedCodexAuth = {
      ensureManagedCodex: async (): Promise<string> => {
        await Bun.sleep(0);
        return "/managed/codex";
      },
      removeManagedCodex: async (): Promise<void> => {
        await Bun.sleep(0);
        isRemoved = true;
      },
      signInCodex: async (): Promise<number> => {
        await Bun.sleep(0);
        return 0;
      },
      updateManagedCodex: async (): Promise<string> => {
        await Bun.sleep(0);
        return "0.52.0";
      },
    };
    expect(await runCodexCli(["codex", "install"], auth)).toStrictEqual({
      code: 0,
      err: [],
      out: ["installing", "installed: /managed/codex"],
    });
    expect(await runCodexCli(["codex", "update"], auth)).toStrictEqual({
      code: 0,
      err: [],
      out: ["updating", "updated: 0.52.0"],
    });
    expect(await runCodexCli(["codex", "remove"], auth)).toStrictEqual({
      code: 0,
      err: [],
      out: ["removing", "removed"],
    });
    expect(isRemoved).toBe(true);
  });
});

describe("sign-in codex models", (): void => {
  it("supports compatible model listing, selection and blank-name refusal", async (): Promise<void> => {
    const selected: string[] = [];
    const auth: ManagedCodexAuth = {
      listManagedCodexModels: async (): Promise<string[]> => {
        await Bun.sleep(0);
        return ["gpt-6.1-sol", "gpt-6.3-astra"];
      },
      selectManagedCodexModel: async (model: string): Promise<void> => {
        await Bun.sleep(0);
        selected.push(model);
      },
      signInCodex: async (): Promise<number> => {
        await Bun.sleep(0);
        return 0;
      },
    };
    expect(await runCodexCli(["codex", "models"], auth)).toStrictEqual({
      code: 0,
      err: [],
      out: ['["gpt-6.1-sol","gpt-6.3-astra"]'],
    });
    expect(
      await runCodexCli(["codex", "model", "gpt-6.3-astra"], auth)
    ).toStrictEqual({
      code: 0,
      err: [],
      out: ["selected: gpt-6.3-astra"],
    });
    expect(selected).toStrictEqual(["gpt-6.3-astra"]);
    expect((await runCodexCli(["codex", "model", "   "], auth)).code).toBe(2);
  });
});

describe("sign-in codex cancellation", (): void => {
  it("aborts cleanly before login when cancelled", async (): Promise<void> => {
    const controller = new AbortController();
    let hasLoggedIn = false;
    const pending = runCodexCli(
      ["codex"],
      {
        ensureManagedCodex: (): Promise<string> =>
          new Promise<string>(() => {
            // Kept pending until cancelled by the test's AbortController.
          }),
        signInCodex: async (): Promise<number> => {
          await Bun.sleep(0);
          hasLoggedIn = true;
          return 0;
        },
      },
      controller.signal
    );
    controller.abort();
    const cancelled = await pending;
    expect(cancelled).toStrictEqual({
      code: 1,
      err: [],
      out: ["installing"],
    });
    expect(hasLoggedIn).toBe(false);
  });
});
