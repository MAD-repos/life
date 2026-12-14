// Short recordings and pendant blocks share the same local-first routing and paid send.
import type { Db } from "@voice/db";
import type { CutSpan } from "../cut/index";
import { cutOggOpus, oggOpusSeconds } from "../cut/index";
import { record } from "../store/index";
import type { TranscriptionConfig } from "./config";
import { parseTranscript, textOf, transcribeNow } from "./mai";
import type { Priority, Unsent } from "./mai-slots";
import {
  maiRanges,
  routeIn,
  transcriptOf,
  uncut,
  unheardOf,
} from "./route-turns";
import type { Heard, Unanswered } from "./speech-service";
import {
  effectiveTranscriber,
  maiDisallowed,
  speechServiceSet,
  transcribeBlock,
} from "./speech-service";

/** Words as text, from a transcript in storage format. */
export const textFrom = (raw: unknown) =>
  textOf(parseTranscript(raw).transcript.words).trim();

export type HeardRoute = "turns" | "mai";
type Hearing = Heard & { cloudOnly?: true };

/** Only a deliberate cloud-only choice can bypass the local speech service. */
export async function hearFirst(
  { config }: { config: TranscriptionConfig; db: Db },
  bytes: Uint8Array,
  seconds: number,
  { priority, signal }: { at: Date; priority: Priority; signal: AbortSignal }
): Promise<
  | Unanswered
  | {
      heard: Hearing;
      route: HeardRoute;
      routed: Heard["turns"];
      text: string;
      /** The speech service's words in storage format (none with no speech service set). */
      transcript: ReturnType<typeof transcriptOf> | null;
    }
> {
  const mode = effectiveTranscriber(config);
  if (mode === "mai") {
    const heard = wholeOf(seconds);
    return {
      heard,
      route: "mai",
      routed: heard.turns,
      text: "",
      transcript: null,
    };
  }
  if (!speechServiceSet(config)) {
    return {
      error: "identity_unavailable",
      message: "Local speech is unavailable",
    };
  }
  const said = await transcribeBlock(config, bytes, signal, priority);
  if ("error" in said) {
    return said;
  }
  const route = routeIn(mode, said.heard);
  if (route.kind === "whole") {
    return { error: "identity_unavailable", message: "Speech mode changed" };
  }
  const { routed } = route;
  const transcript = transcriptOf(said.heard, routed, null);
  return {
    heard: said.heard,
    route: route.kind,
    routed,
    text: textFrom(transcript),
    transcript,
  };
}

// A whole recording as the one turn the router leaves to MAI: no scores and no local words, so
// nothing counts as judged and every word comes from MAI.
const wholeOf = (seconds: number): Hearing => ({
  cloudOnly: true,
  durationSeconds: seconds,
  models: {},
  turns: [
    { end: seconds, language: null, scores: null, speaker: "mai", start: 0 },
  ],
  words: [],
});

// What hearing the routed turns came to: `heard`, the transcript (`maybeBilled` when MAI may have
// billed turns that came back without words; `unheard`, how many routed turns MAI had to hear have
// none of its words, whatever it answered: `unheardOf`), or `later`: MAI took nothing now and billed nothing,
// fine to send again.
type Routed =
  | {
      billableSeconds: number;
      error: string | null;
      kind: "heard";
      maybeBilled: boolean;
      transcript: ReturnType<typeof transcriptOf>;
      unheard: number;
    }
  | { error: string; kind: "later" };

/**
 * The audio's transcript in storage format: the speech service's words, MAI's inside `routed`.
 * `send` is the caller's paid send around the POST (`mai-slots.ts`: a slot, then its claim);
 * `settle` stores what it came to, inside that send, so its slot is freed only once it is stored
 * (and for a transcript with no MAI turns, with no slot). `unsent`: nothing was claimed or sent.
 * Refused or maybe billed, the routed turns stay without words and are never sent again.
 */
export async function hearRouted(
  { config, db }: { config: TranscriptionConfig; db: Db },
  bytes: Uint8Array,
  heard: Hearing,
  routed: Heard["turns"],
  {
    heldBack,
    keyterms,
    ref,
    send,
    settle,
  }: {
    heldBack?: () => string | null;
    keyterms: string[];
    ref: Record<string, string>;
    send: <T>(post: () => Promise<T>) => Promise<T | Unsent>;
    settle: (routed: Routed) => void;
  }
): Promise<Routed | { error: string; kind: "unsent" }> {
  const isWhole = heard.cloudOnly === true;
  const required = isWhole ? "mai" : "hybrid";
  const excerpt = isWhole
    ? { audio: bytes, spans: [{ at: 0, from: 0 }] }
    : cutOggOpus(bytes, maiRanges(routed));
  if (routed.length > 0 && !excerpt) {
    return {
      kind: "unsent",
      error: "No complete audio packets in the selected turns",
    };
  }
  if (!excerpt) {
    const local = {
      billableSeconds: 0,
      error: null,
      kind: "heard" as const,
      maybeBilled: false,
      transcript: transcriptOf(heard, routed, null),
      unheard: unheardOf(routed, heard.words, []),
    };
    settle(local);
    return local;
  }
  const disallowed = maiDisallowed(config, required);
  if (disallowed) {
    return { error: disallowed, kind: "unsent" };
  }
  const sent = await send(async () => {
    const said = await transcribeNow(
      config,
      new Blob([excerpt.audio.slice()]),
      keyterms,
      { required, heldBack }
    );
    record(db, `mai.${said.kind}`, { ...ref, turns: true });
    const outcome = routedOf(said, excerpt);
    settle(outcome);
    return outcome;
  });
  return "unsent" in sent ? { error: sent.unsent, kind: "unsent" } : sent;

  function routedOf(
    said: Awaited<ReturnType<typeof transcribeNow>>,
    cut: { audio: Uint8Array; spans: CutSpan[] }
  ): Routed {
    if (said.kind === "done") {
      const words = uncut(said.transcript.words, cut.spans);
      return {
        billableSeconds: said.billableSeconds,
        error: null,
        kind: "heard",
        maybeBilled: false,
        transcript: transcriptOf(heard, routed, {
          languageCode: said.transcript.languageCode,
          words,
        }),
        unheard: unheardOf(routed, heard.words, words),
      };
    }
    if (said.later) {
      return { error: said.error, kind: "later" };
    }
    return {
      billableSeconds: said.maybeBilled ? (oggOpusSeconds(cut.audio) ?? 0) : 0,
      error: `routed turns are missing: ${said.error.slice(0, 200)}`,
      kind: "heard",
      maybeBilled: said.maybeBilled,
      transcript: transcriptOf(heard, routed, null),
      unheard: unheardOf(routed, heard.words, []),
    };
  }
}
