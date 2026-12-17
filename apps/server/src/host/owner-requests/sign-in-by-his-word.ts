import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { clock } from "../../core/clock";
import { SIGN_IN_FILES } from "../../core/paths";
import { notDone } from "../../core/refused";
import { deletionsNow } from "../../memory/corrections/corrections";
import { answerRequestForOwner } from "../../memory/owner-requests/answer-owner-request";
import { isSignedInBy } from "../../memory/owner-requests/sign-in-refusals";
import {
  isHiddenByDeletion,
  readAll,
} from "../../memory/owner-requests/submitted-request-state";
import { readSubmittedRequestById } from "../../memory/owner-requests/submitted-requests";
import { readOpenRequestForOwner } from "./inbox";
import type { ShownPage } from "./signed-in-page";
import {
  fetchOnSite,
  isOnOrigin,
  OffSite,
  openOnSite,
  readShown,
} from "./signed-in-page";
import type { SiteSession, SiteSignInResult } from "./site-sign-in";
import { signInOnSite } from "./site-sign-in";

// His sign-in from his card's own form (his ruling D1 of 17 Dec 2026): his password comes over the Mac link to
// `POST /sign-in` and goes only to Life's sign-in browser for the card's exact site (`signInOnSite`), never a record, a
// log or a model. One sign-in per card at a time. His card is answered with its `signsIn` option only once the site
// showed him signed in, on the version his form showed; a refused password, an unknown page or a code asked leave the card
// open for his next try. The signed-in browser stays in this process for the card's task until its deadline, and is
// forgotten the moment it closes; his Undo, or a card no longer open, closes it. The asking worker's reads of that site
// (`readSignedInSite`, by the agent tool server over the local route `POST /sign-in/use`) check the card again here.

/** His form's sign-in: the card, its version as his form showed it, his account if he changed it, his password. */
interface SignInByHisWord {
  account?: string | undefined;
  cardVersion: string;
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
/** A signed-in (or code-waiting) browser, with the card's version his form showed. */
interface HeldSession {
  cardVersion: string;
  session: SiteSession;
  state: "codeNeeded" | "signedIn";
}
/** Signed-in (or code-waiting) browsers, by card; one leaves the moment its browser closes. */
const sessions = new Map<string, HeldSession>();

/** Cards whose browser a worker is using now: one use at a time. */
const using = new Set<string>();

/** Deletes card `ref`'s saved files, or every card's with none. */
const forgetSignInFiles = async (ref?: string): Promise<void> => {
  await rm(ref === undefined ? SIGN_IN_FILES : join(SIGN_IN_FILES, ref), {
    force: true,
    recursive: true,
  });
};

/** Closes and forgets card `ref`'s browser, if any: his Undo of a sign-in, or a sign-in that came to nothing. */
const closeSignInSession = async (ref: string): Promise<void> => {
  const held = sessions.get(ref);
  sessions.delete(ref);
  await held?.session.close();
  await forgetSignInFiles(ref);
};

/** Answers card `ref` with its `signsIn` option, the site having shown him signed in, on the version his form showed. */
const answerSignedIn = async (
  ref: string,
  cardVersion: string
): Promise<void> => {
  const card = await readOpenRequestForOwner(ref);
  const signsIn = readAll()
    .get(ref)
    ?.options.find((o: { signsIn?: boolean }): boolean => o.signsIn === true);
  if (signsIn === undefined) {
    throw notDone("this card has no sign-in option.");
  }
  await answerRequestForOwner(
    card,
    { cardVersion, options: [signsIn.id] },
    "connector",
    { isSignedIn: true }
  );
};

/** Holds `session` for card `ref` as `state`, or closes it when the sign-in came to nothing. */
const keepOrClose = async (
  ref: string,
  cardVersion: string,
  result: SiteSignInResult & { session?: SiteSession }
): Promise<void> => {
  const { outcome, session } = result;
  if (
    session !== undefined &&
    (outcome === "signedIn" || outcome === "codeNeeded")
  ) {
    sessions.set(ref, { cardVersion, session, state: outcome });
  } else {
    await session?.close();
  }
};

/** Answers card `ref` once signed in; a card he answered or that closed meanwhile closes its browser, and the refusal stands. */
const answerOrClose = async (
  ref: string,
  cardVersion: string
): Promise<void> => {
  try {
    await answerSignedIn(ref, cardVersion);
  } catch (error: unknown) {
    await closeSignInSession(ref);
    throw error;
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
  // Only a worker's own card wakes someone who can use the session (`SIGN_IN_IS_A_WORKERS`); a card no assignment asked
  // would sign him in for no one.
  if (readAll().get(ref)?.assignment === undefined) {
    throw notDone(
      "no worker asked this sign-in, so no one could use it: Life won't sign in for it."
    );
  }
  if (cardVersion !== card.cardVersion) {
    throw notDone("the card changed since his form showed it: open it again.");
  }
  if (running.has(ref)) {
    throw notDone("a sign-in for this card is already running.");
  }
  running.add(ref);
  try {
    await closeSignInSession(ref);
    let session: SiteSession | undefined;
    const result = await signInOnSite({
      account: account ?? need.account,
      onClosed: (): void => {
        if (session !== undefined && sessions.get(ref)?.session === session) {
          sessions.delete(ref);
        }
        forgetSignInFiles(ref).catch((): undefined => undefined);
      },
      password,
      url: need.url,
    });
    ({ session } = result);
    await keepOrClose(ref, cardVersion, result);
    if (result.outcome === "signedIn") {
      await answerOrClose(ref, cardVersion);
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
    // A card he answered another way, or that closed, since the password step takes no code: its browser closes.
    const card = await readOpenRequestForOwner(ref).catch(
      async (error: unknown): Promise<never> => {
        await closeSignInSession(ref);
        throw error;
      }
    );
    // A card changed since his form showed it spends no code of his: its browser closes, he opens it again.
    if (card.cardVersion !== held.cardVersion) {
      await closeSignInSession(ref);
      throw notDone(
        "the card changed since his form showed it: open it again."
      );
    }
    const result = await held.session.enterCode(code);
    if (result.outcome === "signedIn") {
      sessions.set(ref, { ...held, state: "signedIn" });
      await answerOrClose(ref, held.cardVersion);
    } else if (result.outcome !== "codeNeeded") {
      await closeSignInSession(ref);
    }
    return result;
  } finally {
    running.delete(ref);
  }
};

/** A worker's use of card `ref`'s signed-in browser: read the page, open a page of its site, or save one file of it. */
interface SiteRead {
  open?: string | undefined;
  ref: string;
  save?: string | undefined;
}

/** A file saved from the site, where it waits until the browser closes. */
interface SavedFile {
  path: string;
  size: number;
  type: string;
}

/** File name endings by type; anything else is `.bin`. */
const ENDINGS: Record<string, string> = {
  "application/json": "json",
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "text/csv": "csv",
  "text/html": "html",
  "text/plain": "txt",
};

/** Why card `ref` no longer lends its browser, or undefined: gone, deleted, or no longer answered with its `signsIn` option. */
const cardProblemOf = (ref: string): string | undefined => {
  const card = readSubmittedRequestById(ref);
  if (card === undefined || isHiddenByDeletion(deletionsNow().refs, card)) {
    return "this card is gone.";
  }
  return card.answer !== undefined && isSignedInBy(card.answer, card.options)
    ? undefined
    : "his answer to this card is no longer its sign-in.";
};

/** Writes `bytes` as card `ref`'s next saved file, readable by his user alone. */
const keepFile = async (
  ref: string,
  { bytes, type }: { bytes: Uint8Array; type: string }
): Promise<SavedFile> => {
  const folder = join(SIGN_IN_FILES, ref);
  await mkdir(folder, { mode: 0o700, recursive: true });
  const bare = type.split(";")[0]?.trim().toLowerCase() ?? "";
  const path = join(
    folder,
    `file-${clock().getTime().toString(36)}-${randomUUID().slice(0, 8)}.${ENDINGS[bare] ?? "bin"}`
  );
  await writeFile(path, bytes, { mode: 0o600 });
  return { path, size: bytes.length, type: bare };
};

/** Runs `use` on card `ref`'s held browser; a page found off the card's site closes it. */
const onHeldPage = async <T>(
  ref: string,
  held: HeldSession,
  use: () => Promise<T>
): Promise<T> => {
  try {
    return await use();
  } catch (error: unknown) {
    if (error instanceof OffSite) {
      await closeSignInSession(ref);
      throw notDone(
        "the signed-in browser left the card's site, so Life closed it."
      );
    }
    if (held.session.page.isClosed()) {
      await closeSignInSession(ref);
      throw notDone(
        "the signed-in browser closed meanwhile (his Undo, the 30 minutes, or Chrome stopping)."
      );
    }
    throw error;
  }
};

/**
 * The asking worker's use of card `ref`'s signed-in browser, its card checked again here: still answered with its `signsIn`
 * option and not deleted (else the browser closes), one use at a time, `open` and `save` on the card's exact https origin.
 * Returns what the page shows, or the saved file; never a field's value, a cookie or the browser.
 */
const readSignedInSite = async ({
  open,
  ref,
  save,
}: SiteRead): Promise<SavedFile | ShownPage> => {
  const held = sessions.get(ref);
  if (held?.state !== "signedIn" || held.session.page.isClosed()) {
    throw notDone(
      "no signed-in browser for this card now: it closed (his Undo, the 30 minutes, or a failure)."
    );
  }
  if (using.has(ref)) {
    throw notDone("busy: the browser is still on your last call.");
  }
  using.add(ref);
  try {
    const problem = cardProblemOf(ref);
    if (problem !== undefined) {
      await closeSignInSession(ref);
      throw notDone(problem);
    }
    const { page } = held.session;
    if (open !== undefined && save !== undefined) {
      throw notDone("open or save, not both.");
    }
    for (const target of [open, save]) {
      if (target !== undefined && !isOnOrigin(target, page.origin)) {
        throw notDone(`only pages of ${page.origin} itself.`);
      }
    }
    return await onHeldPage(ref, held, async () => {
      if (save !== undefined) {
        const file = await keepFile(ref, await fetchOnSite(page, save));
        if (page.isClosed()) {
          await forgetSignInFiles(ref);
          throw notDone("the browser closed while saving.");
        }
        return file;
      }
      return open === undefined
        ? await readShown(page)
        : await openOnSite(page, open);
    });
  } finally {
    using.delete(ref);
  }
};

export type { SavedFile, SiteRead };
export {
  closeSignInSession,
  enterCodeByHisWord,
  forgetSignInFiles,
  readSignedInSite,
  signInByHisWord,
};
