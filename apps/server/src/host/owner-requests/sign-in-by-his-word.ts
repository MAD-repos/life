import { notDone } from "../../core/refused";
import { answerRequestForOwner } from "../../memory/owner-requests/answer-owner-request";
import { readAll } from "../../memory/owner-requests/submitted-request-state";
import { readOpenRequestForOwner } from "./inbox";
import type { SiteSession, SiteSignInResult } from "./site-sign-in";
import { signInOnSite } from "./site-sign-in";

// His sign-in from his card's own form (his ruling D1 of 17 Dec 2026): his password comes over the Mac link to
// `POST /sign-in` and goes only to Life's sign-in browser for the card's exact site (`signInOnSite`), never a record, a
// log or a model. One sign-in per card at a time. His card is answered with its `signsIn` option only once the site
// showed him signed in; a refused password, an unknown page or a code asked leave the card open for his next try. The
// signed-in browser stays in this process for the card's task until its deadline.

/** His form's sign-in: the card, its version as his form showed it, his account if he changed it, his password. */
interface SignInByHisWord {
  account?: string | undefined;
  cardVersion?: string | undefined;
  password: string;
  ref: string;
}

/** His form's one-use code for a sign-in waiting on one. */
interface CodeByHisWord {
  code: string;
  ref: string;
}

/** Cards whose sign-in is running now: a second submit waits for the first's outcome. */
const running = new Set<string>();
/** Signed-in (or code-waiting) browsers, by card. */
const sessions = new Map<
  string,
  { session: SiteSession; state: "codeNeeded" | "signedIn" }
>();

/** Closes and forgets card `ref`'s browser, if any. */
const dropSession = async (ref: string): Promise<void> => {
  const held = sessions.get(ref);
  sessions.delete(ref);
  await held?.session.close();
};

/** Answers card `ref` with its `signsIn` option, the site having shown him signed in, on the card as it is now. */
const answerSignedIn = async (ref: string): Promise<void> => {
  const card = await readOpenRequestForOwner(ref);
  const signsIn = readAll()
    .get(ref)
    ?.options.find((o: { signsIn?: boolean }): boolean => o.signsIn === true);
  if (signsIn === undefined) {
    throw notDone("this card has no sign-in option.");
  }
  await answerRequestForOwner(
    card,
    { cardVersion: card.cardVersion, options: [signsIn.id] },
    "connector",
    { isSignedIn: true }
  );
};

/** Holds `session` for card `ref` as `state`, or closes it when the sign-in came to nothing. */
const keepOrClose = async (
  ref: string,
  result: SiteSignInResult & { session?: SiteSession }
): Promise<void> => {
  const { outcome, session } = result;
  if (
    session !== undefined &&
    (outcome === "signedIn" || outcome === "codeNeeded")
  ) {
    sessions.set(ref, { session, state: outcome });
  } else {
    await session?.close();
  }
};

/**
 * His sign-in on card `ref` from his form: refused unless the card is open, asks a `signin`, shows the version his form
 * showed and has no sign-in running. Returns what the site showed, with no secret in it.
 */
const signInByHisWord = async ({
  account,
  cardVersion,
  password,
  ref,
}: SignInByHisWord): Promise<SiteSignInResult> => {
  const card = await readOpenRequestForOwner(ref);
  const need = card.needs?.find(
    (n: { kind: string }): boolean => n.kind === "signin"
  );
  if (need?.kind !== "signin") {
    throw notDone("this card asks no sign-in.");
  }
  if (cardVersion !== undefined && cardVersion !== card.cardVersion) {
    throw notDone("the card changed since his form showed it: open it again.");
  }
  if (running.has(ref)) {
    throw notDone("a sign-in for this card is already running.");
  }
  running.add(ref);
  try {
    await dropSession(ref);
    const result = await signInOnSite({
      account: account ?? need.account,
      password,
      url: need.url,
    });
    await keepOrClose(ref, result);
    if (result.outcome === "signedIn") {
      await answerSignedIn(ref);
    }
    return { outcome: result.outcome, why: result.why };
  } finally {
    running.delete(ref);
  }
};

/** His one-use code for card `ref`'s sign-in waiting on one; the card is answered once the site shows him signed in. */
const enterCodeByHisWord = async ({
  code,
  ref,
}: CodeByHisWord): Promise<SiteSignInResult> => {
  const held = sessions.get(ref);
  if (held?.state !== "codeNeeded") {
    throw notDone("no sign-in on this card is waiting for a code.");
  }
  if (running.has(ref)) {
    throw notDone("a sign-in for this card is already running.");
  }
  running.add(ref);
  try {
    const result = await held.session.enterCode(code);
    if (result.outcome === "signedIn") {
      sessions.set(ref, { session: held.session, state: "signedIn" });
      await answerSignedIn(ref);
    } else if (result.outcome !== "codeNeeded") {
      await dropSession(ref);
    }
    return result;
  } finally {
    running.delete(ref);
  }
};

export { enterCodeByHisWord, signInByHisWord };
