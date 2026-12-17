import type {
  AgentRow,
  AssignmentRow,
  EventRow,
} from "../../agent-service-reads/agent-service-read";
import {
  agentOf,
  agentWaitOf,
  intentionOf,
  queuedEvents,
} from "../../agent-service-reads/agent-service-read";
import { apifyToken } from "../../apify/backend";
import type { AgentRole } from "../../core/agent-role";
import { asDataOf } from "../../core/data-tag";
import { DEVELOPER_CONTACT } from "../../core/life-names";
import {
  LIFE_CODE_DIR,
  LIFE_STATE_DIR,
  OWNER_DATA_DIR,
  selfCommandOf,
} from "../../core/paths";
import type { Truth } from "../../memory/identity/read-truth";
import {
  loadTruth,
  PROJECT_NOTES_MAX,
  projectHeaderOf,
} from "../../memory/identity/read-truth";
import { lifeVoice } from "../../memory/ledger/instructions";
import { renderMatterDocument } from "../../memory/matters/matter-document";
import {
  readMatterById,
  readMergedInto,
} from "../../memory/matters/matter-index-reads";
import { readPacketMatter } from "../../memory/matters/matter-list";
import { RECIPIENT_RULE } from "../../memory/owner-requests/owner-request-pages";
import { clip } from "../../memory/units/units";
import { briefText } from "../../models/prompt-parts";
import { BLOCKS } from "../../wire/answer-blocks";
import { isSecondLifeReading } from "../runtimes/connector-reads";
import type { AgentService } from "../store/agent-service-writes";
import { eventsDataOf } from "../wakes/wake-rule";
import { firstTurnOf } from "./first-turns";
import {
  handStepsTo,
  intentionLineOf,
  readPacketRecords,
} from "./packet-records";

// What a fresh session of a registered agent starts from (`read_agent_turn_context`) and what every one of its sessions must always
// hold (`rulesOf`): its brief, then the agent tool contract.

/**
 * What every session of a registered agent is told after its brief (the agent service spec, 5.4; `prompts/agent-service-brief.v7.md`): the
 * agent tool contract, his one gate (what waits on his yes), Life's voice for its cards, where it may write and how it
 * waits; on his own Life, the send guard (`send-guard.ts`); while he connected Apify
 * (his word of 22 Nov 2026), how to use it.
 */
function contractOf(id: string, isOwn: boolean) {
  const on = [
    isOwn ? "ownLife" : "otherLife",
    ...(!isOwn && isSecondLifeReading() ? ["secondLifeReading"] : []),
    ...(apifyToken() === undefined ? [] : ["apify"]),
  ];
  return briefText("agent-service-brief.v7", on, {
    id,
    lifeVoice: lifeVoice(),
    recipientRule: RECIPIENT_RULE,
  });
}

/** Field rules and examples are available on demand through the main session's reads server. */
const BLOCK_GUIDE = Object.keys(BLOCKS).join(", ");

/**
 * The main session's brief (`prompts/main-session.v14.md`): what it is, how it answers and acts, read at each call so his
 * name stays current. His words come in each message after it. Its `answerFirst` (`prompts/answer-first.v3.md`) is how
 * an answer opens; regression (4 Dec 2026): asked who his usual taxi was, the answer drafted the card first, then
 * retold the draft at length instead of naming her.
 */
export const readMainBrief = () =>
  briefText("main-session.v14", [], {
    answerFirst: briefText("answer-first.v3"),
    blockGuide: BLOCK_GUIDE,
    designHelper: JSON.stringify({
      argv: selfCommandOf(["design", "list"]),
      env: {
        BUN_BE_BUN: "",
        LIFE_CODE_DIR,
        LIFE_OWNER_DATA_DIR: OWNER_DATA_DIR,
        LIFE_STATE_DIR,
      },
    }),
    developerContact: DEVELOPER_CONTACT,
    recipientRule: RECIPIENT_RULE,
  });

/** The Siri session's brief (`prompts/siri-session.v1.md`): it reads, and answers in words Siri speaks. */
export const readSiriBrief = () => briefText("siri-session.v1");

/** The standing roles' briefs, read at each call so his name stays current. */
const ROLE_BRIEFS: Record<AgentRole, () => string> = {
  main: readMainBrief,
  siri: readSiriBrief,
};

/** What every session of `a` must always hold, its brief (a standing role's, `ROLE_BRIEFS`, else `a.brief`) then the agent tool contract (workers): every agent service runtime pins it natively as standing instructions; `read_agent_turn_context` still includes it for sessions opened outside the agent service (`apps/claude-plugin/hooks/life.ts`). */
export const rulesOf = (
  a: Pick<AgentRow, "brief" | "id" | "role">,
  isOwn: boolean
) =>
  a.role ? ROLE_BRIEFS[a.role]() : `${a.brief}\n\n${contractOf(a.id, isOwn)}`;

/**
 * A project in a packet, read as data: its line and his notes from his directory (`projectHeaderOf`, clipped to
 * `PROJECT_NOTES_MAX`), then its situation (`readProjectSituationNow`), in one data block; its running matters are
 * `read_matters`'. Nothing for a project no longer in his directory.
 */
function projectContextOf(
  { projects }: Pick<Truth, "projects">,
  id: string,
  situation: string
) {
  const p = projects.find((x) => x.id === id);
  return p === undefined
    ? []
    : [
        [
          asDataOf(
            "project",
            [
              projectHeaderOf(p),
              clip(p.notes.trim(), PROJECT_NOTES_MAX),
              situation,
            ]
              .filter(Boolean)
              .join("\n")
          ),
          `Its running matters: \`read_matters\` with \`project: "${id}"\`.`,
        ].join("\n"),
      ];
}

/** An assignment's subject as its packet opens: its intention, else its matter as read now. */
function subjectLineOf(
  matter: { document?: unknown; id: string; situation?: unknown } | undefined,
  steps: readonly string[],
  intention: string | undefined
) {
  const intentionLine = intentionLineOf(intention);
  if (intentionLine !== undefined) {
    return intentionLine;
  }
  const summary =
    matter === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(matter).filter(
            ([k]) => k !== "document" && k !== "situation"
          )
        );
  const body =
    summary === undefined
      ? JSON.stringify(`No matter holds ${steps.join(", ")} now.`)
      : asDataOf("matter", JSON.stringify(summary));
  return `Your subject, the matter as read now (\`read_matter\` with ${matter?.id ?? steps[0] ?? "its step"} reads it again):\n${body}`;
}

/** His starting words on a matter assignment when they differ from the matter's own goal. */
const saidLineOf = (
  s: Pick<AssignmentRow, "matter_id" | "said">,
  goalText?: string
) =>
  s.said !== null && s.matter_id !== null && s.said !== goalText
    ? [`His words starting this work: ${JSON.stringify(s.said)}`]
    : [];

/**
 * `read_agent_turn_context`: what a fresh session starts from: its one matter as read now (`oneMatter`: where it stands, its goal and
 * next step, its steps so far); then each of its projects' context (`projectContextOf`), the brief, the
 * contract, its notes, its agent wait, its queued events (facts only) and its open request. When it starts turn `turn`'s
 * fresh session, that turn is handed every step of the matter this one read holds (`handStepsTo`). The brief and the contract (`rulesOf`) are left out when its runtime pins them.
 */
export async function readAgentTurnContext(
  agentService: AgentService,
  s: AssignmentRow,
  isOwn: boolean,
  turn?: number,
  selectedEvents?: readonly Pick<EventRow, "name" | "payload">[]
) {
  const { db } = agentService;
  const a = agentOf(db, s.agent_id);
  if (a === null) {
    return "";
  }
  const held = agentWaitOf(a, s);
  const queued = selectedEvents ?? queuedEvents(db, s.id);
  const intention = s.matter_id === null ? intentionOf(db, s.id) : undefined;
  const subject = s.matter_id ?? intention;
  const steps = subject === undefined ? [] : [subject];
  const truth = await loadTruth();
  const { ids, matter, situations } = await readPacketMatter(
    steps,
    truth,
    s.matter_id ?? undefined
  );
  if (turn !== undefined && steps.length > 0) {
    handStepsTo(
      db,
      turn,
      (matter?.steps ?? []).map((x) => x.ref)
    );
  }
  const projects = ids.map((p, i) =>
    projectContextOf(truth, p, situations[i] ?? "")
  );
  const storedMatter =
    s.matter_id === null
      ? undefined
      : readMatterById(readMergedInto()(s.matter_id));
  const workingDocument = storedMatter
    ? renderMatterDocument(storedMatter)
    : "";
  const { pending, marks } = readPacketRecords(db, s, { turn });
  return [
    subjectLineOf(matter, steps, intention),
    ...saidLineOf(s, matter?.goal?.text),
    ...projects.flat(),
    // Every agent service runtime pins `rulesOf` natively (`turn !== undefined`); keep it in `read_agent_turn_context` (`turn === undefined`)
    // for sessions opened outside the agent service (`apps/claude-plugin/hooks/life.ts`).
    ...(turn === undefined ? [rulesOf(a, isOwn)] : []),
    firstTurnOf(s).trim(),
    `Working document:\n${workingDocument ? asDataOf("notes", workingDocument) : "(none yet)"}`,
    ...(held
      ? [
          `Your wait${held.isDefault ? " (the default: the agent service set it, replace it with set_assignment_wake_conditions)" : ""}: ${JSON.stringify({ events: held.events, reason: held.reason, until: held.until })}`,
        ]
      : []),
    `Events waiting:\n${eventsDataOf(queued)[0] ?? "(none)"}`,
    `Your pending requests for the owner: ${pending.map((d) => d.id).join(", ") || "none"}`,
    ...marks,
  ].join("\n\n");
}
