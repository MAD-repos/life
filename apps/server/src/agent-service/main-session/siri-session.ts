import { MAIN_ASK } from "../../agent-service-reads/agent-service-read";
import { isRequestedRuntime } from "../../agent-service-reads/requested-work";
import { SIRI_TAB } from "../../agent-service-reads/thread-reads";
import { clock, MIN } from "../../core/clock";
import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import { settings } from "../../core/settings";
import { localTime } from "../../memory/time/zone-store";
import type {
  MainSessionAnswer,
  MainSessionAsk,
} from "../../wire/main-session-wire";
import { COULD_NOT_FINISH } from "../../wire/main-session-wire";
import { runAgentTurn } from "../agent-turns/run-agent-turn";
import { readSiriBrief, standingPlaceOf } from "../assignments/role-agents";
import { sessionAgentFor } from "../assignments/session-agent";
import type { Run, Runtime } from "../runtimes/contract";
import { PrePromptCancelled } from "../runtimes/contract";
import {
  applyRuntimeFallbackIfNeeded,
  runtimeFor,
} from "../runtimes/runtime-fallback";
import type { AgentService } from "../store/agent-service-writes";
import { storedAnswerOf } from "./main-session";
import { carriedOf } from "./main-session-fresh";
import { hearAnswer } from "./main-session-lines";
import type { TurnState } from "./main-session-turn-state";
import {
  COULD_NOT_START,
  endOfMainTurn,
  notEnded,
  settleMainSessionAnswer,
} from "./main-turn-end";
import { endEntryWith, openEntry } from "./thread-entries";
import { sendThreadPush } from "./thread-pushes";

// The Siri session (role `siri`): answers what Siri hands over from his phone (`ask_life` with `siri`). Apple's model
// wrote those words, so its turns only read (`isReadsOnlyRole`): no shell, no tool that writes. It runs beside the main
// session, one fresh session per ask, and neither steers the other.
// Privacy: Siri speaks the answer, so Apple's software, its private cloud included, handles it and the question. Only
// while `phone.siri` is on (his switch, on by default, his word of 17 Dec 2026; SECURITY.md, "What leaves the Mac").

/** What Siri says while his setting is off. */
export const SIRI_OFF = "Siri is off in Life's settings.";
/** What Siri says when a question comes while another is being answered. */
export const SIRI_NOT_YET =
  "Siri's questions don't reach Life's agents yet: ask in the Life app.";

export const SIRI_BUSY = "Life is still on your last question from Siri.";

/** Past it, his phone has likely stopped waiting (Siri gives an intent 30 s, the phone waits 20): the outcome is pushed. */
const LATE_AFTER_MS = 18_000;

/** How long one question may run: he has no Stop for it and another waits its turn, so a stuck one must end by itself. */
const SIRI_TURN_LIMIT: number = 5 * MIN;

/** How a Siri turn's run ends: by itself, or past `limit` made to, as one Life couldn't finish. */
export async function endOfSiriTurn(
  runtime: Pick<Runtime, "cancel" | "stop">,
  run: Run & { ref: string },
  limit: number = SIRI_TURN_LIMIT
): ReturnType<typeof endOfMainTurn> {
  const late = Promise.withResolvers<"late">();
  const timer = setTimeout(() => {
    runtime.cancel(run.ref).catch(notEnded("cancel"));
    late.resolve("late");
  }, limit);
  const ended = await endOfMainTurn(runtime, run, late.promise).finally(() =>
    clearTimeout(timer)
  );
  return ended.end.why === "cancelled"
    ? { ...ended, end: { ...ended.end, why: COULD_NOT_FINISH } }
    : ended;
}

const isSiriOn = (): boolean => settings().phone?.siri !== false;

/** The asks this process is answering, by key: a retry waits for the same answer. */
const running = new WeakMap<
  AgentService["db"],
  Map<string, { end: Promise<MainSessionAnswer>; words: string }>
>();

type SiriAsk = Pick<MainSessionAsk, "key" | "words">;

/** One ask's turn on thread entry `entry`, in a fresh read-only session let go at its end; its answer. */
async function answerSiri(
  agentService: AgentService,
  words: string,
  entry: number
): Promise<MainSessionAnswer> {
  const { db } = agentService;
  const fail = (what: string): MainSessionAnswer => {
    endEntryWith(db, entry, what, true);
    return { entry, kind: "error", what };
  };
  const failOnOwnReason = (why: string): MainSessionAnswer => {
    log("agent-service.turn", { ok: false, what: "siri.failed", why });
    return fail(COULD_NOT_START);
  };
  const place = await standingPlaceOf(agentService, "siri", readSiriBrief());
  if ("why" in place) {
    return failOnOwnReason(place.why);
  }
  if (!isRequestedRuntime(place.a)) {
    return failOnOwnReason("Waiting for the selected runtime and model");
  }
  const { s } = place;
  const a = await applyRuntimeFallbackIfNeeded(agentService, place.a);
  const runtime = runtimeFor(agentService, a.runtime);
  if (!runtime) {
    return failOnOwnReason(`no runtime ${a.runtime}`);
  }
  const noLine = (): undefined => undefined;
  const heard = hearAnswer(agentService, entry, undefined, noLine, noLine);
  // No act of its turn exists to check against his words, so nothing registers it (`turnsIn`).
  const state: TurnState = {
    acts: [],
    entry,
    followUps: new Map(),
    isTap: false,
    say: noLine,
    words: [],
  };
  let answer: MainSessionAnswer | undefined;
  let ref: string | undefined;
  try {
    const result = await runAgentTurn(agentService, {
      agent: a,
      assignmentId: s.id,
      cause: MAIN_ASK,
      context: {
        awaitEnd: (run, at) =>
          endOfSiriTurn(runtime, { ...run, ref: at.ref ?? "" }),
        entry,
        mode: "ask",
        onDispatched: noLine,
        prepareSettleInTx: async (end, isOwnFailure) => {
          const settled = await settleMainSessionAnswer(
            end,
            heard,
            state,
            entry,
            isOwnFailure
          );
          ({ answer } = settled);
          return settled.write;
        },
      },
      dispatch: async ({ signal, turn }) => {
        // Turned off while it was prepared: nothing is asked.
        if (!isSiriOn()) {
          throw new PrePromptCancelled(SIRI_OFF);
        }
        const run = await runtime.talk(
          sessionAgentFor(db, a, {
            assignmentId: s.id,
            cause: MAIN_ASK,
            session: null,
            turnId: turn,
          }),
          null,
          `${carriedOf(db, entry, true)}It is ${localTime(clock().toISOString())}. The question, as Siri wrote it: ${JSON.stringify(words)}`,
          heard.hear,
          signal,
          true
        );
        ({ ref } = run);
        return {
          cancel: () => runtime.cancel(run.ref).catch(noLine),
          isFresh: true,
          run,
          session: { link: run.link, ref: run.ref },
        };
      },
    });
    if (result.kind === "busy") {
      return fail(SIRI_BUSY);
    }
    if (result.kind === "refused") {
      return isSiriOn() ? failOnOwnReason(result.why) : fail(SIRI_OFF);
    }
    return answer ?? failOnOwnReason(`no answer settled (${result.kind})`);
  } finally {
    if (ref !== undefined) {
      await runtime.stop(ref).catch(noLine);
    }
  }
}

/** Answers on `entry`, then logs how it went (never a word of it) and pushes an outcome his phone stopped waiting for. */
async function answerAndTell(
  agentService: AgentService,
  words: string,
  entry: number
): Promise<MainSessionAnswer> {
  const { db } = agentService;
  const started = clock().getTime();
  const answer = await answerSiri(agentService, words, entry).catch(
    (error: unknown): MainSessionAnswer => {
      log("agent-service.turn", {
        ...errorOf(error),
        ok: false,
        what: "siri.failed",
      });
      endEntryWith(db, entry, COULD_NOT_START, true);
      return { entry, kind: "error", what: COULD_NOT_START };
    }
  );
  const ms = clock().getTime() - started;
  const isReply = answer.kind === "reply";
  log("agent-service.turn", { ms, ok: isReply, what: "siri.answered" });
  if (ms > LATE_AFTER_MS) {
    sendThreadPush(
      db,
      isReply ? "thread.answered" : "thread.failed",
      entry
    ).catch((error: unknown) =>
      log("agent-service.asks", { ...errorOf(error), ok: false, what: "siri" })
    );
  }
  return answer;
}

/**
 * What Siri handed over, answered: one thread entry and at most one turn per key (a retry hears the same answer, and one
 * a restart cut is never asked again). Refused before anything is stored while his setting is off, and its answer is
 * kept from Siri when he turned it off meanwhile.
 */
export async function askSiriSession(
  agentService: AgentService,
  { key, words }: SiriAsk
): Promise<MainSessionAnswer> {
  if (!isSiriOn()) {
    return { kind: "error", what: SIRI_OFF };
  }
  // Its turns only read, and no read-only turn runs on the embedded T3 yet: refused before anything is stored.
  if (agentService.isHisAsksOnly) {
    return { kind: "error", what: SIRI_NOT_YET };
  }
  if (!(key && words)) {
    return { kind: "error", what: "Not done: Siri gave no words or no key." };
  }
  const { db } = agentService;
  const byKey = running.get(db) ?? new Map();
  running.set(db, byKey);
  let ask = byKey.get(key);
  if (!ask) {
    const stored = storedAnswerOf(db, key, { siri: true, words });
    if (stored?.kind) {
      return stored;
    }
    const entry =
      stored?.entry ?? openEntry(db, { key, screen: { tab: SIRI_TAB }, words });
    ask = {
      end: answerAndTell(agentService, words, entry).finally(() =>
        byKey.delete(key)
      ),
      words,
    };
    byKey.set(key, ask);
  }
  if (ask.words !== words) {
    return { kind: "error", what: "Not done: this key asked other words." };
  }
  const answer: MainSessionAnswer = await ask.end;
  return isSiriOn() ? answer : { kind: "error", what: SIRI_OFF };
}
