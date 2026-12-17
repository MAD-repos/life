import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { z } from "zod";
import { clock } from "../../core/clock";
import { CHROME } from "../../core/platform";

// A card's site sign-in (the Vault plan, "Sign-in"; his rulings D1 and D2 of 17 Dec 2026): Chrome in a fresh profile of
// its own, driven over a pipe (`--remote-debugging-pipe`), never a port, so no other process on the Mac can attach. It
// opens the card's exact HTTPS origin, fills his account and password there alone, checking the top frame's origin
// before every keystroke, submits, and reads what the page shows next: signed in, refused, a code asked, or unknown.
// The password crosses only the pipe: never a script's text, a log, an error or a record. The profile is deleted on
// every path.
//
// Privacy: his account, password and one-use code go to the sign-in card's exact HTTPS origin alone, then the requests
// the browser makes there for the card's task (SECURITY.md, "What leaves the Mac"). Off: no sign-in card is asked while
// `canSignInNow` is false, and he can answer any card with another option.

/** What a sign-in came to: what the page showed after it, never Life's guess of success. */
type SiteSignInOutcome = "codeNeeded" | "failed" | "signedIn" | "unknown";

interface SiteSignInResult {
  outcome: SiteSignInOutcome;
  /** Why, in words with no secret: what the page showed. */
  why: string;
}

/** A live sign-in: its browser, held for a code step and the task's work, closed by its owner or its deadline. */
interface SiteSession {
  close: () => Promise<void>;
  /** Types a one-use code into the page's code field and reads the outcome again. */
  enterCode: (code: string) => Promise<SiteSignInResult>;
  readonly origin: string;
}

interface SiteSignIn {
  account?: string | undefined;
  /** Extra Chrome switches, for tests (a self-signed test site). */
  chromeArgs?: readonly string[];
  password: string;
  /** How long the browser lives before it closes itself. */
  sessionMs?: number;
  url: string;
}

type Send = (
  method: string,
  params: Record<string, unknown>,
  sessionId?: string
) => Promise<unknown>;

interface Browser {
  close: () => Promise<void>;
  send: Send;
  session: string;
}

const CALL_MS = 15_000;
const SETTLE_MS = 8000;
const POLL_MS = 400;
const SESSION_MS = 600_000;
const HTTPS = "https:";
const ENTER_KEY = 13;
const DEBUG_OUT_FD = 3;
const DEBUG_IN_FD = 4;

/** Where the page stands, read by a script that returns booleans and a url only: never a field's value. */
const READ_PAGE = `(() => {
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  const inputs = [...document.querySelectorAll("input")].filter(shown);
  for (const e of document.querySelectorAll("[data-life-fill]")) e.removeAttribute("data-life-fill");
  const password = inputs.find((e) => e.type === "password");
  const code = inputs.find((e) => e.autocomplete === "one-time-code" || /otp|2fa|totp|one.?time|verification|code/i.test(e.name + " " + e.id) && e.type !== "password" && e.type !== "hidden");
  const user = inputs.find((e) => ["username", "email"].includes(e.autocomplete) || e.type === "email") ?? inputs.find((e) => (e.type === "text" || e.type === "tel") && e !== code && (!password || e.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING));
  if (password) password.setAttribute("data-life-fill", "password");
  if (code && !password) code.setAttribute("data-life-fill", "code");
  if (user && user !== code) user.setAttribute("data-life-fill", "user");
  return { code: Boolean(code) && !password, password: Boolean(password), ready: document.readyState === "complete", same: window.__lifeBefore === true, url: location.href, user: Boolean(user) && user !== code };
})()`;

/** Marks the document before a submit, so a read after it can tell the page that answered. */
const MARK_BEFORE = "window.__lifeBefore = true";

const PageState = z.object({
  code: z.boolean(),
  password: z.boolean(),
  ready: z.boolean(),
  /** Still the document Life marked before submitting (`MARK_BEFORE`). */
  same: z.boolean(),
  url: z.string(),
  user: z.boolean(),
});
type PageState = z.infer<typeof PageState>;

const Message = z.object({
  error: z.object({ message: z.string() }).optional(),
  id: z.number().optional(),
  result: z.unknown().optional(),
});
type Message = z.infer<typeof Message>;
const Evaluated = z.object({ result: z.object({ value: PageState }) });
const NodeId = z.object({ nodeId: z.number() });
const DocumentRoot = z.object({ root: NodeId });
const Targets = z.object({
  targetInfos: z.array(z.object({ targetId: z.string(), type: z.string() })),
});
const Attached = z.object({ sessionId: z.string() });
const Navigated = z.object({ errorText: z.string().optional() });

type FieldName = "code" | "password" | "user";

/** One CDP connection over Chrome's pipe: calls (each bounded), refused once Chrome is gone. */
const pipeOf = (proc: ChildProcess): Send => {
  const out = proc.stdio[DEBUG_OUT_FD];
  const inp = proc.stdio[DEBUG_IN_FD];
  if (!(out instanceof Writable && inp instanceof Readable)) {
    throw new Error("Chrome's pipe did not open");
  }
  let next = 0;
  let rest = "";
  const waiting = new Map<number, (m: Message) => void>();
  inp.on("data", (chunk: Buffer): void => {
    const parts = `${rest}${chunk.toString("utf8")}`.split("\0");
    rest = parts.pop() ?? "";
    const messages = parts.map(
      (part: string): Message => Message.parse(JSON.parse(part))
    );
    for (const m of messages) {
      const settle = m.id === undefined ? undefined : waiting.get(m.id);
      settle?.(m);
      waiting.delete(m.id ?? 0);
    }
  });
  proc.on("exit", (): void => {
    for (const settle of waiting.values()) {
      settle({ error: { message: "Chrome closed" } });
    }
    waiting.clear();
  });
  return (
    method: string,
    params: Record<string, unknown>,
    sessionId?: string
  ): Promise<unknown> =>
    new Promise<unknown>((resolve, reject) => {
      if (proc.exitCode !== null) {
        reject(new Error("Chrome closed"));
        return;
      }
      next += 1;
      const id = next;
      const timer = setTimeout((): void => {
        waiting.delete(id);
        reject(new Error(`${method} timed out`));
      }, CALL_MS);
      waiting.set(id, (m: Message): void => {
        clearTimeout(timer);
        if (m.error) {
          reject(new Error(`${method}: ${m.error.message}`));
        } else {
          resolve(m.result ?? {});
        }
      });
      const session = sessionId === undefined ? {} : { sessionId };
      out.write(`${JSON.stringify({ id, method, params, ...session })}\0`);
    });
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve: () => void): void => {
    setTimeout(resolve, ms);
  });

/** The exact origin a url names, scheme, host and port. */
const originOf = (url: string): string => new URL(url).origin;

/** The page's state, its top frame's url included. */
const readPage = async (b: Browser): Promise<PageState> =>
  Evaluated.parse(
    await b.send(
      "Runtime.evaluate",
      { expression: READ_PAGE, returnByValue: true },
      b.session
    )
  ).result.value;

/** Whether a read after a submit shows the page's answer: a new document, or the marked one with its form changed. */
const isAnswered = (state: PageState): boolean =>
  !state.same || state.code || !state.password;

/**
 * The page's state once it loaded and reads the same twice (after a submit, once `isAnswered` too), or the last read at
 * `until`; a read torn by a navigation is tried again.
 */
const readSettledPage = async (
  b: Browser,
  until: number,
  isAfterSubmit: boolean,
  previous = ""
): Promise<PageState | undefined> => {
  await sleep(POLL_MS);
  const state = await readPage(b).catch((): undefined => undefined);
  const key = JSON.stringify(state ?? {});
  const isDone =
    state?.ready === true &&
    key === previous &&
    (!isAfterSubmit || isAnswered(state));
  if (isDone || clock().getTime() >= until) {
    return state;
  }
  return readSettledPage(b, until, isAfterSubmit, key);
};

/** Types `text` into the field marked `which`, after checking the page is still on `origin`. */
const typeInto = async (
  b: Browser,
  origin: string,
  which: FieldName,
  text: string
): Promise<void> => {
  const state = await readPage(b);
  if (originOf(state.url) !== origin) {
    throw new Error("the page left the card's site before filling");
  }
  const { root } = DocumentRoot.parse(
    await b.send("DOM.getDocument", {}, b.session)
  );
  const { nodeId } = NodeId.parse(
    await b.send(
      "DOM.querySelector",
      { nodeId: root.nodeId, selector: `[data-life-fill="${which}"]` },
      b.session
    )
  );
  if (nodeId === 0) {
    throw new Error(`no ${which} field on the page`);
  }
  await b.send("DOM.focus", { nodeId }, b.session);
  await b.send("Input.insertText", { text }, b.session);
};

/** Marks the document, then presses Enter in the focused field: the page submits its own form. */
const pressEnter = async (b: Browser): Promise<void> => {
  await b.send("Runtime.evaluate", { expression: MARK_BEFORE }, b.session);
  const key = {
    code: "Enter",
    key: "Enter",
    windowsVirtualKeyCode: ENTER_KEY,
  };
  await b.send(
    "Input.dispatchKeyEvent",
    { ...key, text: "\r", type: "keyDown" },
    b.session
  );
  await b.send("Input.dispatchKeyEvent", { ...key, type: "keyUp" }, b.session);
};

/** What the page shows once it settles after a submit. */
const settleOutcome = async (
  b: Browser,
  origin: string
): Promise<SiteSignInResult> => {
  const state = await readSettledPage(b, clock().getTime() + SETTLE_MS, true);
  if (state?.ready !== true) {
    return { outcome: "unknown", why: "the site did not finish loading" };
  }
  if (originOf(state.url) !== origin) {
    return {
      outcome: "unknown",
      why: `the page moved to ${new URL(state.url).host}`,
    };
  }
  if (state.code) {
    return { outcome: "codeNeeded", why: "the site asks for a one-use code" };
  }
  if (state.password) {
    return {
      outcome: "failed",
      why: "the site shows its password form again",
    };
  }
  return { outcome: "signedIn", why: "the site's sign-in form is gone" };
};

/** Attaches to Chrome's one page over its pipe. */
const attach = async (send: Send): Promise<string> => {
  const { targetInfos } = Targets.parse(await send("Target.getTargets", {}));
  const page = targetInfos.find(
    (t: { type: string }): boolean => t.type === "page"
  );
  if (!page) {
    throw new Error("Chrome opened no page");
  }
  const { sessionId } = Attached.parse(
    await send("Target.attachToTarget", {
      flatten: true,
      targetId: page.targetId,
    })
  );
  await send("Page.enable", {}, sessionId);
  return sessionId;
};

/** Starts Chrome in a fresh profile on the pipe, and attaches to its one page. */
const launch = async (chromeArgs: readonly string[]): Promise<Browser> => {
  if (CHROME === undefined) {
    throw new Error("Chrome is not on this Mac");
  }
  const profile = await mkdtemp(join(tmpdir(), "life-sign-in-"));
  const proc = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-pipe",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      ...chromeArgs,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }
  );
  const close = async (): Promise<void> => {
    proc.kill();
    await rm(profile, { force: true, recursive: true });
  };
  try {
    const send = pipeOf(proc);
    return { close, send, session: await attach(send) };
  } catch (error: unknown) {
    await close();
    throw error;
  }
};

/** Opens `url` and waits for its page to load. */
const open = async (b: Browser, url: string): Promise<void> => {
  const { errorText } = Navigated.parse(
    await b.send("Page.navigate", { url }, b.session)
  );
  if (errorText !== undefined) {
    throw new Error(`the site did not open: ${errorText}`);
  }
  await readSettledPage(b, clock().getTime() + SETTLE_MS, false);
};

/** Fills the account (its own step first when the site asks for it alone) and the password, then submits. */
const fillAndSubmit = async (
  b: Browser,
  origin: string,
  account: string | undefined,
  password: string
): Promise<SiteSignInResult | undefined> => {
  let state = await readPage(b);
  if (!state.password && state.user && account !== undefined) {
    await typeInto(b, origin, "user", account);
    await pressEnter(b);
    state =
      (await readSettledPage(b, clock().getTime() + SETTLE_MS, true)) ?? state;
  }
  if (!state.password) {
    return { outcome: "unknown", why: "the site shows no password field" };
  }
  if (state.user && account !== undefined) {
    await typeInto(b, origin, "user", account);
  }
  await typeInto(b, origin, "password", password);
  await pressEnter(b);
  return undefined;
};

/** Words of an error, with the password never among them. */
const wordsOf = (error: unknown, password: string): string =>
  (error instanceof Error ? error.message : "failed").replaceAll(
    password,
    "[hidden]"
  );

/**
 * Signs in to the card's site (`url`, exact HTTPS origin) with his account and password, and keeps the browser for a code
 * step and the task's work until `close` or its deadline. Every failure closes it; a returned reason never names a secret.
 */
const signInOnSite = async ({
  account,
  chromeArgs = [],
  password,
  sessionMs = SESSION_MS,
  url,
}: SiteSignIn): Promise<SiteSignInResult & { session?: SiteSession }> => {
  if (new URL(url).protocol !== HTTPS) {
    throw new Error("a sign-in goes only to an https site");
  }
  const origin = originOf(url);
  const b = await launch(chromeArgs);
  const deadline = setTimeout((): void => {
    b.close().catch((): undefined => undefined);
  }, sessionMs);
  const close = async (): Promise<void> => {
    clearTimeout(deadline);
    await b.close();
  };
  try {
    await open(b, url);
    if (originOf((await readPage(b)).url) !== origin) {
      await close();
      return {
        outcome: "unknown",
        why: "the site sent the browser elsewhere before signing in",
      };
    }
    const result =
      (await fillAndSubmit(b, origin, account, password)) ??
      (await settleOutcome(b, origin));
    if (result.outcome === "failed" || result.outcome === "unknown") {
      await close();
      return result;
    }
    const enterCode = async (code: string): Promise<SiteSignInResult> => {
      await typeInto(b, origin, "code", code);
      await pressEnter(b);
      return settleOutcome(b, origin);
    };
    return { ...result, session: { close, enterCode, origin } };
  } catch (error: unknown) {
    await close();
    return { outcome: "unknown", why: wordsOf(error, password) };
  }
};

export type { SiteSession, SiteSignInResult };
export { signInOnSite };
