import { clock } from "../../core/clock";
import { AGENT_SERVICE_ID } from "../../core/life-names";
import {
  readEach,
  readRequiredTranscript,
} from "../../memory/units/unit-words";
import { isSettledAfter } from "../../sources/voice-server/voice-server-speech";
import type { TranscriptTurn } from "../../sources/voice-server/voice-server-transcript";
import type { Store } from "../../sources/voice-server/voice-store";
import {
  LIVE,
  turnRef,
  turnsBetween,
  whose,
  writeMarks,
} from "../../sources/voice-server/voice-turns";
import { ask } from "../owner-requests/asks";

// Hears "hey Life" in his recorded speech: his turns that follow are a span. Every span is recorded in the store as a
// mark (`writeMarks`): Life keeps what he says to it. Every span is also an ask of the agent service (`ask`), which routes it to
// one agent (`agent-service/main-session/spoken-and-told-ask-intake.ts`). No model call: the two words wake it, and the agent judges the rest.

const SPACES = /\s+/u;
const NON_WORD = /\W+/g;
/** One wake word as the voice server may write it: its words, with any spaces or punctuation between them. */
const phrase = (w: string) =>
  w.trim().split(SPACES).map(RegExp.escape).join(String.raw`\W+`);
/**
 * "hey" as the voice server writes it, then the spaces and punctuation after it: "Hej" on 21 Oct (audit 4), never the end of a
 * longer word.
 */
const GREETING = String.raw`\b(?:hey|hej|hei|hé|ey)\W+`;
/** Life's wake ("hey Life"); "live" is how the voice server wrote it on 21 Oct (audit 4): a mishearing, low confidence. */
const LIFE_WAKE = { misheard: ["live"], wake: ["life"] };
/** A wake word as heard, compared: lower case, one space between words. */
const asHeard = (w: string) => w.toLowerCase().replace(NON_WORD, " ").trim();
const NAMES = new Set(LIFE_WAKE.wake.map(asHeard));
/** A greeting then Life's name or a mishearing of it, whatever the case. */
const WAKE = new RegExp(
  String.raw`${GREETING}(${[...LIFE_WAKE.wake, ...LIFE_WAKE.misheard].map(phrase).join("|")})\b`,
  "i"
);
/** Life's wake: the pattern, and whether a wake word is its name, not a mishearing (a misheard one wakes only on his own turn, as `low`). */
export const wakes = () => ({
  isName: (word: string) => NAMES.has(asHeard(word)),
  wake: WAKE,
});
/** A pause longer than this between two of his turns (one's end to the next's start) closes the ask. */
const GAP_MS = 15_000;
/** How long a wake with no speaker waits for the voice server to name him (70% of recordings within 10 s, 5% more by 40 s). */
const NAMING_MS = 40_000;

type Confidence = "high" | "low";

/** How sure a turn's wake is: his "hey Life" high, an unattributed one or his misheard one low; else none. */
const wakeOf = (t: Turn): Confidence | undefined => {
  const words = wakeWords(t);
  if (words.some((w) => wakes().isName(w)) && t.who !== "other") {
    return t.who === "me" ? "high" : "low";
  }
  return words.length > 0 && t.who === "me" ? "low" : undefined;
};

/** The wake words in a turn: Life's name or a misheard one. */
const wakeWords = (t: Turn): string[] =>
  [...t.text.matchAll(new RegExp(wakes().wake, "gi"))].flatMap((m) =>
    m[1] ? [m[1]] : []
  );

/** One turn as the hearing sees it: whose it is (his, unattributed, someone else's) and its words. */
export interface Turn {
  at: string;
  /** When it ended, and when the voice server's feed first brought it (both `at` on a turn stored before 20 Oct). */
  end: string;
  ref: string;
  seen: string;
  text: string;
  who: "me" | "unknown" | "other";
}

/**
 * The spans in a conversation's turns (all of them, in order, so the indexes are `fetch --from-turn`'s), woken at or
 * after `from`: a wake turn, then the following turns of the same speaker until another speaker, a 15 s pause or a new
 * wake. Its confidence is `wakeOf`'s.
 */
export const spansIn = (turns: Turn[], from: string) =>
  turns.flatMap((t, i) => {
    const confidence = wakeOf(t);
    if (t.at < from || !confidence) {
      return [];
    }
    const rest = turns.slice(i + 1);
    const cut = rest.findIndex(
      (n, k) =>
        n.who !== t.who ||
        wakeOf(n) ||
        Date.parse(n.at) - Date.parse((rest[k - 1] ?? t).end) > GAP_MS
    );
    const span = turns.slice(i, cut < 0 ? turns.length : i + 1 + cut);
    return [
      {
        at: t.at,
        confidence,
        quote: span.map((s) => s.text.trim()).join(" "),
        ref: t.ref,
        timing: {
          arrived: span.reduce((a, s) => (s.seen > a ? s.seen : a), t.seen),
          ended: (span.at(-1) ?? t).end,
        },
        turns: span.map((_, k) => i + k),
      },
    ];
  });

/**
 * Where a conversation's speech from `from` on stands for hearing: `complete` once its last turn is someone else's,
 * ends a recording nobody spoke after (`endedOnSilence`), or the voice server has settled the conversation (`closed`), as `isSettledAfter` has it:
 * the voice server's own signals, never a timing rule of Life's. Else `open` (the next recording may go on with it).
 */
export const speechIn = (store: Store, conversation: string, from: string) => {
  const last = turnsBetween(store, conversation, from).at(-1);
  if (!last || whose(last) === "other") {
    return "complete";
  }
  return isSettledAfter(store, { conversation, jobId: last.jobId })
    ? "complete"
    : "open";
};

/**
 * Hears one conversation from `from` on and records its marks and asks, except an ask whose wake has no speaker and is
 * younger than NAMING_MS (the voice server may still name him: a `low` ask stays low): `heard` false while one is held; `marked`
 * when its marks (its spans) changed. The words are fetched from the voice server; a
 * failed fetch throws (the watcher hears the conversation again), never reads as silence.
 */
export const hear = async (
  store: Store,
  conversation: string,
  from: string,
  now = clock().getTime()
) => {
  const all = turnsBetween(store, conversation);
  // His words as a deletion leaves them: what he deleted is never heard, never asked on.
  const words = await readEach(
    all.filter((t): boolean => t.at >= from).map((t) => t.jobId),
    readRequiredTranscript
  );
  const turns = all.map(
    (t): Turn => ({
      at: t.at,
      end: t.end ?? t.at,
      ref: turnRef(t.jobId, t.turnIndex, t.at),
      seen: t.seen ?? t.at,
      text: words.get(t.jobId)?.[t.turnIndex]?.text ?? "",
      who: whose(t),
    })
  );
  // A wake with no speaker, younger than NAMING_MS: held, so the voice server can still name him.
  const held = (a: { timing: { arrived: string }; turns: number[] }) =>
    turns[a.turns[0] ?? -1]?.who === "unknown" &&
    now - Date.parse(a.timing.arrived) < NAMING_MS;
  const spans = spansIn(turns, from);
  for (const a of spans.filter((x) => !held(x))) {
    ask(
      { at: a.at, quote: a.quote, ref: a.ref },
      {
        agent: AGENT_SERVICE_ID,
        confidence: a.confidence,
        conversation,
        turns: a.turns,
      },
      "watch",
      "heard its wake",
      now,
      a.timing
    );
  }
  // Each span, held ones too, is a mark: its unit carries it and is always read (units.ts, episodes.ts).
  const marked = writeMarks(
    store,
    conversation,
    from,
    spans.map((a) => a.turns.flatMap((i) => turns[i]?.ref ?? [])),
    // Only the marks of turns holding Life's wake are heard again: an older "hey <agent>" mark stays.
    turns
      .filter((t): boolean => wakeWords(t).length > 0)
      .map((t): string => t.ref)
  );
  // His misheard wake is an ask only once the voice server names him: a turn with no speaker yet waits too.
  const misheard = turns.some(
    (t): boolean =>
      t.who === "unknown" &&
      wakeWords(t).some((w) => !wakes().isName(w)) &&
      now - Date.parse(t.seen) < NAMING_MS
  );
  return { heard: !(spans.some(held) || misheard), marked };
};

/** Small grace past `pressedAt` so the final spoken syllable isn't clipped while excluding later sentences. */
const PRESS_WORD_GRACE_MS = 500;
/** How far back to scan turns in the conversation holding a press for continuations/corrections. */
const PRESS_CONTEXT_LOOKBACK_MS = 120_000;

/**
 * Slices one transcript turn's text up to `cutoffMs` using word-level capture timings when available.
 * Respects owner deletions (empty `turn.text` stays empty) and voice-server quiet/media exclusions
 * (empty `captureTiming.text` stays empty). Returns the bounded text and last included word end instant.
 */
export function boundedTurnText(
  turn: TranscriptTurn | undefined,
  turnStartMs: number,
  turnEndMs: number,
  cutoffMs: number
): { endMs: number; text: string } {
  if (!turn || turn.text.trim() === "") {
    return { endMs: turnStartMs, text: "" };
  }
  const timing = turn.captureTiming;
  if (timing) {
    if (timing.text.trim() === "") {
      return { endMs: turnStartMs, text: "" };
    }
    const baseMs = Date.parse(timing.at);
    if (Number.isFinite(baseMs) && timing.words.length > 0) {
      let utf16 = 0;
      let keptUtf16 = 0;
      let lastEndMs = baseMs;
      for (const [startOffset, endOffset, len] of timing.words) {
        if (baseMs + startOffset <= cutoffMs) {
          utf16 += len;
          keptUtf16 = utf16;
          lastEndMs = baseMs + endOffset;
        } else {
          break;
        }
      }
      const text = timing.text.slice(0, keptUtf16).trim();
      return { endMs: lastEndMs, text };
    }
  }
  if (turnStartMs > cutoffMs) {
    return { endMs: turnStartMs, text: "" };
  }
  return { endMs: Math.min(turnEndMs, cutoffMs), text: turn.text.trim() };
}

/**
 * Hears one settled short button press: extracts the trailing coherent verified owner request
 * ending at/just before `pressedAt` (including continuations and corrections separated by <= GAP_MS),
 * bounded at `pressedAt + PRESS_WORD_GRACE_MS` so later speech on the same page is never included.
 *
 * - Earlier conversation turns remain context via `conversation` + `turns`, never authority.
 * - Simultaneous spoken wake ("hey Life") inside the trailing owner span anchors at the wake turn,
 *   producing the exact same `ref` as `spansIn` so both triggers deduplicate to one ask across restarts.
 * - Unattributed trailing speech younger than `NAMING_MS` waits (`heard: false`) for speaker naming.
 * - Ambiguous/bystander/missing fresh speech records a truthful low-confidence or no-fresh-speech ask
 *   without executing any action or falling back to old speech.
 */
function recordNoFreshSpeechPress(
  press: { id: string; pressedAt: string },
  now: number
) {
  ask(
    { at: press.pressedAt, quote: "", ref: `press:${press.id}` },
    {
      agent: AGENT_SERVICE_ID,
      confidence: "none",
      noFreshSpeech: true,
      trigger: "press",
    },
    "watch",
    "pendant press with no fresh speech",
    now
  );
  return { heard: true, marked: false };
}

export async function hearPress(
  store: Store,
  press: { id: string; pressedAt: string; readyAt?: string | null },
  now = clock().getTime()
): Promise<{ heard: boolean; marked: boolean }> {
  const pressedMs = Date.parse(press.pressedAt);
  const cutoffMs = pressedMs + PRESS_WORD_GRACE_MS;
  const searchFrom = new Date(
    pressedMs - PRESS_CONTEXT_LOOKBACK_MS
  ).toISOString();
  const searchTo = new Date(cutoffMs).toISOString();

  // Find the conversation holding the latest live turn at or before `cutoffMs` within lookback.
  const latestRow = store.db
    .query<{ conversation: string }, [string, string]>(
      `select t.conversation_id as conversation
      from turns t join conversations c on c.id = t.conversation_id
      where ${LIVE} and t.start_at <= ?2 and coalesce(t.end_at, t.start_at) >= ?1
      order by t.start_at desc, t.job_id desc, t.turn_index desc limit 1`
    )
    .get(searchFrom, searchTo);

  if (!latestRow) {
    return recordNoFreshSpeechPress(press, now);
  }

  const { conversation } = latestRow;
  const all = turnsBetween(store, conversation);
  const windowJobs = all
    .filter(
      (t) =>
        Date.parse(t.at) <= cutoffMs &&
        Date.parse(t.end ?? t.at) >= pressedMs - PRESS_CONTEXT_LOOKBACK_MS
    )
    .map((t) => t.jobId);
  const words = await readEach(windowJobs, (jobId) =>
    readRequiredTranscript(jobId, true)
  );

  interface BoundedTurn extends Turn {
    boundedEndMs: number;
    index: number;
  }
  const bounded: BoundedTurn[] = all.map((t, index) => {
    const startMs = Date.parse(t.at);
    const endMs = Date.parse(t.end ?? t.at);
    const slice = boundedTurnText(
      words.get(t.jobId)?.[t.turnIndex],
      startMs,
      endMs,
      cutoffMs
    );
    return {
      at: t.at,
      boundedEndMs: slice.endMs,
      end: t.end ?? t.at,
      index,
      ref: turnRef(t.jobId, t.turnIndex, t.at),
      seen: t.seen ?? t.at,
      text: slice.text,
      who: whose(t),
    };
  });

  // Latest non-empty turn at or before `cutoffMs`.
  let endIdx = -1;
  for (let i = bounded.length - 1; i >= 0; i -= 1) {
    const t = bounded[i];
    if (t && Date.parse(t.at) <= cutoffMs && t.text !== "") {
      endIdx = i;
      break;
    }
  }
  const tail = endIdx >= 0 ? bounded[endIdx] : undefined;
  if (!tail || pressedMs - tail.boundedEndMs > GAP_MS) {
    return recordNoFreshSpeechPress(press, now);
  }

  // Wait for speaker naming if the trailing speech is still unattributed and fresh.
  if (tail.who === "unknown") {
    if (now - Date.parse(tail.seen) < NAMING_MS) {
      return { heard: false, marked: false };
    }
    ask(
      { at: tail.at, quote: tail.text, ref: tail.ref },
      {
        agent: AGENT_SERVICE_ID,
        confidence: "low",
        conversation,
        trigger: "press",
        turns: [tail.index],
      },
      "watch",
      "pendant press with unattributed speaker",
      now,
      { arrived: tail.seen, ended: new Date(tail.boundedEndMs).toISOString() }
    );
    return { heard: true, marked: false };
  }

  // Bystander spoke right before the press: never act on another speaker's words.
  if (tail.who === "other") {
    ask(
      { at: press.pressedAt, quote: "", ref: `press:${press.id}` },
      {
        agent: AGENT_SERVICE_ID,
        bystanderSpeech: true,
        confidence: "low",
        conversation,
        trigger: "press",
      },
      "watch",
      "pendant press after another speaker",
      now
    );
    return { heard: true, marked: false };
  }

  // Verified owner speech: walk back across contiguous owner turns (continuations/corrections)
  // separated by <= GAP_MS, stopping at any other speaker or pause > GAP_MS.
  let startIdx = endIdx;
  while (startIdx > 0) {
    const prev = bounded[startIdx - 1];
    const curr = bounded[startIdx];
    if (!(prev && curr) || prev.who !== "me" || prev.text === "") {
      break;
    }
    const gap = Date.parse(curr.at) - prev.boundedEndMs;
    if (gap > GAP_MS) {
      break;
    }
    startIdx -= 1;
  }

  // If the trailing owner span contains a spoken wake ("hey Life"), anchor at the latest wake turn
  // so `ref` matches `spansIn` identically and both triggers deduplicate to one ask even after restart.
  for (let i = endIdx; i >= startIdx; i -= 1) {
    const t = bounded[i];
    if (t && wakeOf(t)) {
      startIdx = i;
      break;
    }
  }

  const span = bounded.slice(startIdx, endIdx + 1);
  const first = span[0] ?? tail;
  const quote = span.map((s) => s.text).join(" ");
  const timing = {
    arrived: span.reduce((a, s) => (s.seen > a ? s.seen : a), first.seen),
    ended: new Date(tail.boundedEndMs).toISOString(),
  };

  ask(
    { at: first.at, quote, ref: first.ref },
    {
      agent: AGENT_SERVICE_ID,
      confidence: "high",
      conversation,
      trigger: "press",
      turns: span.map((s) => s.index),
    },
    "watch",
    "pendant press",
    now,
    timing
  );

  // Record marks on the pressed turns without wiping existing spoken-wake marks.
  const marked = writeMarks(
    store,
    conversation,
    first.at,
    [span.map((s) => s.ref)],
    [first.ref]
  );

  return { heard: true, marked };
}
