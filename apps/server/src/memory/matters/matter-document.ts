import type { MatterNow } from "../../records/matter-event";
import { MatterWatch, titleOfMatter } from "../../records/matter-event";
import type { WaitFilter } from "../../records/registered-agent";
import { eventFilterOf } from "../../records/registered-agent";

const MAX_WATCH_TRIGGERS = 20;

const tagOf = (prefix: string, value?: string, suffix = ""): string =>
  value !== undefined && value.length > 0 ? prefix + value + suffix : "";

/**
 * An agent service wait (`AgentWait`) as a matter's watch: up to 20 message/payment filters, plus optional portable
 * evidence anchor (`afterRef` / `effectiveAt`) and fallback reason. Pure.
 */
const matterWatchOf = (wait: {
  afterRef?: string;
  effectiveAt?: string;
  events: readonly WaitFilter[];
  fallbackReason?: string;
  reason: string;
  until?: string;
}): MatterWatch | undefined => {
  const triggers = wait.events
    .filter((f) => !f.channels?.includes("places"))
    .slice(0, MAX_WATCH_TRIGGERS)
    .map(eventFilterOf);
  const parsed = MatterWatch.safeParse({
    ...(wait.afterRef !== undefined && wait.afterRef.length > 0
      ? { afterRef: wait.afterRef }
      : {}),
    ...(wait.effectiveAt !== undefined && wait.effectiveAt.length > 0
      ? { effectiveAt: wait.effectiveAt }
      : {}),
    ends: false,
    expects: wait.reason,
    ...(wait.fallbackReason !== undefined && wait.fallbackReason.length > 0
      ? { fallbackReason: wait.fallbackReason }
      : {}),
    triggers,
    ...(wait.until !== undefined && wait.until.length > 0
      ? { until: wait.until }
      : {}),
  });
  return triggers.length > 0 && parsed.success ? parsed.data : undefined;
};

/** Prose lines written by a model on a matter, for long-number grounding checks. Pure. */
const writtenLinesOfMatter = (m: {
  goal?: string;
  nextStep?: { text?: string; waitsOn?: string } | null;
  steps?: readonly { text?: string }[];
  title?: string;
  unknowns?: readonly string[];
  watch?: { expects?: string } | null;
}): string[] =>
  [
    m.title,
    m.goal,
    m.nextStep?.text,
    m.nextStep?.waitsOn,
    m.watch?.expects,
    ...(m.unknowns ?? []),
    ...(m.steps ?? []).map((s) => s.text),
  ].filter((x): x is string => x !== undefined && x.length > 0);

/**
 * Renders the single durable working Markdown document for matter `m` (shared by `read_matter` and fresh agent turns).
 * When `m.bodySuppressed` is set after a deletion, renders strictly from surviving authoritative state plus independent
 * owner corrections — never re-exposing deleted or stale older prose. Pure.
 */
const renderMatterDocument = (m: MatterNow): string => {
  const sections: string[] = [`# ${titleOfMatter(m)}`, `Goal: ${m.goal}`];
  if (m.body !== undefined && m.body.length > 0 && m.bodySuppressed !== true) {
    sections.push(m.body);
  }
  if (m.ownerNotes !== undefined && m.ownerNotes.length > 0) {
    sections.push(
      `## Owner corrections\n${m.ownerNotes.map((n) => "- ".concat(n.text)).join("\n")}`
    );
  }
  const openSteps = m.steps.filter((s) => s.ending === undefined);
  if (openSteps.length > 0) {
    const lines = openSteps.map(
      (s) => `- [${s.owes}] ${s.text ?? s.id}${tagOf(" (due ", s.due, ")")}`
    );
    sections.push(`## Open steps\n${lines.join("\n")}`);
  }
  if (m.watch !== undefined) {
    sections.push(
      `## Waiting\n${m.watch.expects}${tagOf(" (from ", m.watch.who, ")")}${tagOf(" — fallback ", m.watch.until)}`
    );
  }
  if (m.control === "owner") {
    sections.push(
      `## Control\nOwner is handling this directly${tagOf(" (since ", m.heldSince, ")")}.`
    );
  }
  const deadlineLine = tagOf("Deadline: ", m.deadline ?? undefined);
  if (deadlineLine.length > 0) {
    sections.push(deadlineLine);
  }
  if (m.unknowns !== undefined && m.unknowns.length > 0) {
    sections.push(
      `## Open questions\n${m.unknowns.map((u) => "- ".concat(u)).join("\n")}`
    );
  }
  return sections.join("\n\n");
};

export { matterWatchOf, renderMatterDocument, writtenLinesOfMatter };
