import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cliEnv } from "../../core/cli-env";
import { MIN } from "../../core/clock";
import { sha256Hasher } from "../../core/hash";
import { exec, readProgram } from "../../core/proc";
import { writeSignInKey } from "../../core/secret";
import { engineKeys } from "../../models/llm";
import { readClaudeAuthStatus } from "../../models/runtime-auth";
import { hostPlatform } from "../platform/host-platform";

// The sign-in command: a key or an account made in his own browser, which the setup window runs and reads line by line.
// `open: <url>` is a page it opens in the default browser (the command never opens one), `installing` means Claude Code
// is being installed. Exit 0 is done; anything else failed, with a short reason on stderr.
// Privacy: the OpenRouter code goes to openrouter.ai once, for the key (`/api/v1/auth/keys`); Claude Code's installer is
// downloaded from claude.ai, and its sign-in is its own, in his browser. What they make stays on this Mac
// (`SECRETS.signInKeys`). Turn it off by picking another engine in setup (SECURITY.md, "What leaves the Mac").

const OPENROUTER_AUTH = "https://openrouter.ai/auth";
const OPENROUTER_KEYS = "https://openrouter.ai/api/v1/auth/keys";
const CALLBACK_PATH = "/life";
/** How long he has to allow Life in his browser. */
const WAIT = 10 * MIN;
const PAGE = "Back to Life: you can close this tab.";
/** How often the Claude sign-in looks for its page and its status: often enough that the page opens at once. */
const WAIT_STEP = 500;
/** How often it asks Claude Code whether he is in. */
const STATUS_STEP = 2000;
const AN_HTTPS_PAGE = /^https:\/\/\S+$/u;
const A_LOCAL_CALLBACK = /^http:\/\/(?:localhost|127\.0\.0\.1):\d+\/callback$/u;

/** The verifier's challenge: its SHA-256, base64url without padding. */
export const challengeOf = (verifier: string) =>
  sha256Hasher().update(verifier).digest("base64url");

/** The page he allows Life on: the loopback callback carrying the state, the challenge and the key's label and limit. */
export const authUrlOf = (parts: {
  challenge: string;
  port: number;
  state: string;
}) => {
  const url = new URL(OPENROUTER_AUTH);
  url.searchParams.set(
    "callback_url",
    `http://localhost:${parts.port}${CALLBACK_PATH}?state=${parts.state}`
  );
  url.searchParams.set("code_challenge", parts.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("limit", "20");
  url.searchParams.set("key_label", "Life");
  return url.toString();
};

/** The code a callback carries, only when its state is this sign-in's: a wrong state's code is refused. */
export const codeOf = (url: URL, state: string) =>
  url.pathname === CALLBACK_PATH && url.searchParams.get("state") === state
    ? (url.searchParams.get("code") ?? undefined)
    : undefined;

/** The name OpenRouter's key is stored under: its engine's own key, else the usual one. */
export const openRouterKeyName = () =>
  engineKeys().openrouter?.[0] ?? "OPENROUTER_API_KEY";

/** The key the code mints, or none when OpenRouter refused the exchange. */
async function exchangeSignInCode(
  code: string,
  verifier: string
): Promise<string | undefined> {
  try {
    const answered = await fetch(OPENROUTER_KEYS, {
      body: JSON.stringify({
        code,
        code_challenge_method: "S256",
        code_verifier: verifier,
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
      signal: AbortSignal.timeout(MIN),
    });
    const key = (await answered.json()) as { key?: unknown };
    return typeof key.key === "string" && key.key ? key.key : undefined;
  } catch {
    // A refused or timed-out exchange mints no key; the caller prints the failure.
  }
  return undefined;
}

/** OpenRouter's PKCE sign-in: a loopback server waits for his browser's answer, then the key it mints is kept. */
export async function signInOpenRouter(
  open: (url: string) => void
): Promise<SignInResult> {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  let code: string | undefined;
  const answer = Promise.withResolvers<void>();
  const timer = setTimeout(() => answer.resolve(), WAIT);
  const server = Bun.serve({
    fetch: (request) => {
      const found = codeOf(new URL(request.url), state);
      if (found) {
        code = found;
        clearTimeout(timer);
        answer.resolve();
      }
      return new Response(PAGE, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
    hostname: "127.0.0.1",
    port: 0,
  });
  const { port } = server;
  if (port === undefined) {
    server.stop();
    clearTimeout(timer);
    return {
      error: "OpenRouter: the loopback server didn't listen.",
      ok: false,
    };
  }
  open(authUrlOf({ challenge: challengeOf(verifier), port, state }));
  await answer.promise;
  server.stop();
  if (!code) {
    return { error: "OpenRouter: no answer in 10 minutes.", ok: false };
  }
  const key = await exchangeSignInCode(code, verifier);
  if (!key) {
    return { error: "OpenRouter refused the key's exchange.", ok: false };
  }
  writeSignInKey(openRouterKeyName(), key);
  return { ok: true };
}

/** Whether Claude Code is on this Mac, as the engine check reads it: `readProgram` gives the bare name back when not. */
const isClaudeFound = () => readProgram("claude") !== "claude";

/** Claude Code's installer, when it isn't on this Mac. */
export async function installClaude(
  installing: () => void
): Promise<SignInResult> {
  if (isClaudeFound()) {
    return { ok: true };
  }
  installing();
  const installed = await exec(hostPlatform.installClaudeArgs, {
    env: cliEnv(),
    timeout: WAIT,
  });
  return installed.code === 0
    ? { ok: true }
    : {
        error: "Claude Code's installer failed.",
        exitCode: installed.code,
        ok: false,
      };
}

/** The page Claude Code's login opens, when it is its own sign-in: one that comes back to the login on this computer
 * (`redirect_uri=http://localhost:<port>/callback`), never the page that ends on a code to paste. Pure. */
export const claudeSignInPageOf = (opened: string): string | undefined => {
  const page = opened.trim();
  if (!(AN_HTTPS_PAGE.test(page) && URL.canParse(page))) {
    return undefined;
  }
  const back = new URL(page).searchParams.get("redirect_uri") ?? "";
  return A_LOCAL_CALLBACK.test(back) ? page : undefined;
};

/** A browser for Claude Code's login that only writes down the page it is given (`BROWSER`, which it honours): Life
 * then opens that page itself and can open it again. macOS only; elsewhere the login opens its own page. */
const pageCatcherOf = (folder: string) => {
  const page = join(folder, "page");
  const browser = join(folder, "browser.sh");
  writeFileSync(
    browser,
    `#!/bin/sh\nprintf '%s' "$1" > '${page}.part' && mv '${page}.part' '${page}'\n`,
    {
      mode: 0o700,
    }
  );
  return { browser, page };
};

/** Claude Code's sign-in in his browser: its own login runs, the page it opens is handed on (Life opens it, and again
 * on his tap), and its status says when he is in. */
export async function signInClaude(
  signal: AbortSignal,
  open?: (url: string) => void
): Promise<SignInResult> {
  const program = readProgram("claude");
  if ((await readClaudeAuthStatus(program)).loggedIn) {
    return { ok: true };
  }
  const folder =
    open && hostPlatform.isClaudePageCaught
      ? mkdtempSync(join(tmpdir(), "life-claude-sign-in-"))
      : undefined;
  const catcher = folder ? pageCatcherOf(folder) : undefined;
  let isHandedOn = false;
  const handOn = () => {
    if (isHandedOn || !(catcher && open && existsSync(catcher.page))) {
      return;
    }
    const page = claudeSignInPageOf(readFileSync(catcher.page, "utf8"));
    if (page) {
      isHandedOn = true;
      open(page);
    }
  };
  const login = Bun.spawn([program, "auth", "login"], {
    env: catcher ? { ...cliEnv(), BROWSER: catcher.browser } : cliEnv(),
    stderr: "ignore",
    stdin: "ignore",
    stdout: "ignore",
    windowsHide: true,
  });
  const stopped = Promise.withResolvers<void>();
  const abort = () => {
    login.kill();
    stopped.resolve();
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    for (let waited = 0; waited < WAIT; waited += WAIT_STEP) {
      // biome-ignore lint/performance/noAwaitInLoops: bounded authentication polling, interrupted when setup closes
      await Promise.race([Bun.sleep(WAIT_STEP), stopped.promise]);
      if (signal.aborted) {
        return { ok: false };
      }
      handOn();
      if (
        waited % STATUS_STEP === 0 &&
        (await readClaudeAuthStatus(program)).loggedIn
      ) {
        return { ok: true };
      }
    }
    return { error: "Claude: no sign-in in 10 minutes.", ok: false };
  } finally {
    login.kill();
    signal.removeEventListener("abort", abort);
    if (folder) {
      rmSync(folder, { force: true, recursive: true });
    }
  }
}

export interface SignInResult {
  error?: string;
  exitCode?: number;
  ok: boolean;
}
