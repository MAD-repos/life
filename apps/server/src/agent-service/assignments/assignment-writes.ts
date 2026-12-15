import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type {
  AgentRow,
  AssignmentRow,
} from "../../agent-service-reads/agent-service-read";
import {
  agentHomeOf,
  agentOf,
  assignmentOf,
  currentAssignmentOf,
  filtersOf,
  focusCursorOf,
  isFull,
  openAssignmentsOf,
  openTurn,
  readCursor,
  resolveNotesPath,
} from "../../agent-service-reads/agent-service-read";
import type { HandedKind } from "../../agent-service-reads/agent-service-turn-reads";
import {
  currentSubjectOf,
  hasCurrentWait,
  subjectBoundaryOf,
  subjectCursorOf,
} from "../../agent-service-reads/requested-work";
import type { AgentRole } from "../../core/agent-role";
import { clock } from "../../core/clock";
import { commitPaths } from "../../core/git";
import { newId } from "../../core/hash";
import { AGENT_SERVICE_ID } from "../../core/life-names";
import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import { pathInside } from "../../core/path-inside";
import { AGENT_SERVICE_AGENT_FOLDERS } from "../../core/paths";
import { requestedWorkSince, settings } from "../../core/settings";
import { EVENT_CHANNELS } from "../../events/event-channels";
import { unknownInFilterOf } from "../../events/event-match";
import {
  isWaitable,
  MESSAGE_RECEIVED,
  waitChannelsOf,
} from "../../events/events";
import { filterRefusalOf } from "../../events/wait-filters";
import { ask as recordAsk } from "../../host/owner-requests/asks";
import { matterWatchOf } from "../../memory/matters/matter-document";
import {
  readMatterById,
  readMergedInto,
} from "../../memory/matters/matter-index-reads";
import { appendMatterEvent } from "../../memory/matters/matter-writer";
import { readPeople } from "../../memory/people/read-people";
import { parseCursor } from "../../memory/reads/changes";
import { encode } from "../../memory/store/page-cursor";
import { enabledSources } from "../../memory/units/sources";
import type { MatterWatch } from "../../records/matter-event";
import { sourcesOfMatter } from "../../records/matter-event";
import type { OpenedBy } from "../../records/registered-agent";
import { MatterId } from "../../wire/matter-id";
import { withdrawOpenRequests } from "../owner-requests/owner-request-asks";
import { runtimeFor } from "../runtimes/runtime-fallback";
import { revokeAgentTurnCredentials } from "../runtimes/session-tool-credentials";
import type { AgentService } from "../store/agent-service-writes";
import {
  closeOpenAssignment,
  forgetShownSteps,
  markTurnHeard,
  recordToldWork,
  releaseMatterWork,
  runAgentServiceTransaction,
  saveCursor,
  upsertMatterWork,
  writeWait,
} from "../store/agent-service-writes";
import {
  addAgent,
  addAssignment,
  repointAssignmentToMatter,
} from "../store/agent-session-writes";
import { waitOf, withStandingOf } from "../wakes/wake-rule";

// An assignment's lifecycle, written by the agent service and by an agent's registered agent tools (`agent-tool-mcp.ts`, which checks it is
// active): how an agent is registered, an assignment opened, re-pointed, waited, noted and closed. Each writes its row
// at once; an agent service turn running notes that it was heard from (`heard_at`) and how it will end.

const didWriteStoredMatterBody = (
  s: AssignmentRow,
  text: string,
  opts: { expectedRevision?: number; opId?: string }
): boolean => {
  if (typeof s.matter_id !== "string" || s.matter_id.length === 0) {
    return false;
  }
  const existing = readMatterById(readMergedInto()(s.matter_id));
  if (!existing) {
    return false;
  }
  const expected =
    opts.expectedRevision === undefined
      ? undefined
      : new Map([[existing.id, opts.expectedRevision]]);
  appendMatterEvent(
    {
      at: clock().toISOString(),
      body: text,
      by: "code",
      kind: "revised",
      matterId: existing.id,
      ...(opts.opId !== undefined && opts.opId.length > 0
        ? { opId: opts.opId }
        : {}),
      refs: sourcesOfMatter(existing).slice(0, 6),
    },
    { expectedRevisions: expected }
  );
  return true;
};

/** The wait a new assignment opens with (`openAssignment`): due at once, never its agent's own. */
export const FIRST_TURN_WAIT = "first turn";

/** Where a new assignment's notes file goes: in his agents repo (`agentService.agentsRepo`), else under the agent service's folders. */
const notesPathOf = (id: string) =>
  resolveNotesPath(`assignments/${id}/NOTES.md`);

/**
 * Writes assignment `assignment`'s subject, replacing the old one (his re-point): binds `matter` in
 * `assignment.matter_id` and `matter_work`. Nothing of the old subject counts as shown on the new (`forgetShownSteps`).
 */
export function writeSubject(
  { db }: AgentService,
  agent: string,
  assignment: string,
  matter: string
) {
  const prev = assignmentOf(db, assignment);
  if (prev?.matter_id && prev.matter_id !== matter) {
    releaseMatterWork(db, prev.matter_id, agent);
  }
  repointAssignmentToMatter(db, assignment, matter);
  forgetShownSteps(db, assignment);
  const a = agentOf(db, agent);
  upsertMatterWork(db, {
    agentId: agent,
    lease: a?.status === "stopped" ? "parked" : "idle",
    matterId: matter,
    session: a?.session ?? null,
  });
}

/** Opens an assignment for agent `agent` on `matter` (creating its `matter_work` lease), or on a standing `intention` (its `ins_…` id, anchored), else its own. Its id. */
export function openAssignment(
  { db }: AgentService,
  agent: string,
  a: { intention?: string; matter?: string; openedBy: OpenedBy; said?: string }
) {
  const id = newId("asg");
  const now = clock().toISOString();
  const { matter = null, openedBy, said = null } = a;
  db.transaction(() => {
    addAssignment(db, {
      agentId: agent,
      id,
      intention: a.intention,
      matter,
      notesPath: notesPathOf(id),
      openedAt: now,
      openedBy,
      said,
      waitReason: FIRST_TURN_WAIT,
    });
    if (matter) {
      const row = agentOf(db, agent);
      upsertMatterWork(db, {
        agentId: agent,
        lease: row?.status === "stopped" ? "parked" : "idle",
        matterId: matter,
        session: row?.session,
      });
    }
  })();
  return id;
}

/** Keep each matter's notes, cards, turns and instructions on their original
 * assignment. The old work can still receive his explicit answer. */
export const focusMatter = (
  service: AgentService,
  agent: string,
  matter: string
): void => {
  const { db } = service;
  const previous = currentAssignmentOf(db, agent, true);
  if (
    previous &&
    previous.closed_at === null &&
    previous.matter_id !== matter
  ) {
    saveCursor(
      db,
      subjectCursorOf(previous.id),
      JSON.stringify(subjectBoundaryOf(db, newId("subject")))
    );
  }
  const target = openAssignmentsOf(db, agent).find(
    (s) => s.matter_id === matter
  );
  const id =
    target?.id ?? openAssignment(service, agent, { matter, openedBy: "owner" });
  saveCursor(db, focusCursorOf(agent), id);
};

/** Writes a new active registered agent runtime profile. Its id and folder. */
export function insertAgent(
  db: AgentService["db"],
  a: {
    brief: string;
    effort?: string;
    folder?: string;
    model?: string;
    name?: string;
    role?: AgentRole;
    runtime: string;
  }
) {
  const id = newId("agt");
  const folder = a.folder ?? join(AGENT_SERVICE_AGENT_FOLDERS, id);
  addAgent(db, {
    brief: a.brief,
    createdAt: clock().toISOString(),
    effort: a.effort ?? null,
    folder,
    id,
    model: a.model ?? null,
    name: a.name ?? null,
    role: a.role ?? null,
    runtime: a.runtime,
  });
  mkdirSync(folder, { recursive: true });
  return { folder, id };
}

/**
 * Registers an agent on his words (`insertAgent`), with its own assignment (on `matter` instead when given): active, its
 * first turn due now, in its standing `role` when it has one (one active or stopped of each: the store refuses a
 * second). Refused while the agent service keeps its most agents.
 */
export function register(
  agentService: AgentService,
  a: Parameters<typeof insertAgent>[1] & { matter?: string }
) {
  const { db } = agentService;
  if (isFull(db)) {
    throw new Error(
      "Not done: the agent service keeps 50 agents active at most."
    );
  }
  return db.transaction(() => {
    const { id } = insertAgent(db, a);
    openAssignment(agentService, id, { matter: a.matter, openedBy: "owner" });
    return id;
  })();
}

/**
 * Writes matter assignment `s`'s matter `watch` event in `matter-log.jsonl`: its wait's message/payment triggers, or
 * `null` (no watch) for a wait without any, a finish, a close or a re-point off it (`applyAgentChanges`). The log refuses a
 * clear on a matter with no watch.
 * Not cleared: a first turn that never began (it set no wait) and his Start on another agent (the new assignment's
 * first `set_assignment_wake_conditions` replaces it).
 */
export function writeMatterWatch(
  s: { matter_id: string | null },
  watch: MatterWatch | null,
  at: Date
) {
  // A lone step's assignment (`obs_…`) works no log matter: it has no watch.
  const matter = MatterId.safeParse(s.matter_id);
  if (!matter.success) {
    return;
  }
  appendMatterEvent({
    at: at.toISOString(),
    by: "code",
    kind: "watch",
    matterId: matter.data,
    watch,
  });
}

/** A reply can arrive before the first listening poll. Record missing source ends
 * before committing the wait, preserving unread rows for all other assignments. */
const prepareMessageWait = ({ db, sources }: AgentService): void => {
  if (requestedWorkSince() === undefined) {
    return;
  }
  const positions = parseCursor(readCursor(db, MESSAGE_RECEIVED) ?? undefined);
  const apps = sources ?? enabledSources().filter(isWaitable);
  const missing = apps.flatMap((source) => {
    if (!source.incoming || positions[source.name] !== undefined) {
      return [];
    }
    try {
      // An unavailable source has no trustworthy end. The poll can resume from
      // its first row because it bounds content reads by the requested wait.
      return [
        [source.name, source.missing?.() ? 0 : source.incoming().end] as const,
      ];
    } catch (error) {
      log("source.read", {
        ...errorOf(error),
        ok: false,
        source: source.name,
        what: "events",
      });
      return [[source.name, 0] as const];
    }
  });
  if (missing.length > 0) {
    saveCursor(
      db,
      MESSAGE_RECEIVED,
      encode({ ...positions, ...Object.fromEntries(missing) })
    );
  }
};

/**
 * `set_assignment_wake_conditions`: assignment `s`'s new wait, or why it is refused (the old wait then stands): a channel unknown, off or that
 * cannot be read, keys a filter's channels cannot answer, a person who is no one Life knows, or an account not his.
 * On a matter assignment, also records the matter's `watch` event (its triggers, or none) in `matter-log.jsonl`.
 */
export async function setAssignmentWakeConditions(
  agentService: AgentService,
  s: AssignmentRow,
  input: unknown,
  at = clock(),
  beforeCommit?: () => AssignmentRow,
  afterCommit?: (cur: AssignmentRow) => void
) {
  const r = waitOf(input, at.getTime());
  if (!r.wait) {
    return r;
  }
  const asked = r.wait;
  const channels = agentService.channels ?? EVENT_CHANNELS;
  const lists = waitChannelsOf(agentService.sources, channels);
  for (const f of asked.events) {
    const refusal = filterRefusalOf(f, lists, channels);
    if (refusal) {
      return { error: refusal };
    }
  }
  if (asked.events.length > 0) {
    const people = await readPeople();
    const unknown = asked.events
      .map((f) => unknownInFilterOf(f, people))
      .find(Boolean);
    if (unknown) {
      return { error: unknown };
    }
    prepareMessageWait(agentService);
  }
  // His standing filters carry over from the wait this one replaces, read in the commit (`withStandingOf`).
  let committed = s;
  const result = runAgentServiceTransaction(agentService.db, () => {
    const cur = beforeCommit ? beforeCommit() : s;
    committed = cur;
    const merged = withStandingOf(
      hasCurrentWait(agentService.db, cur) ? filtersOf(cur) : [],
      asked
    );
    if ("wait" in merged) {
      writeWait(agentService.db, cur.id, merged.wait, false);
      markTurnHeard(agentService.db, cur, "waited");
      afterCommit?.(cur);
    }
    return merged;
  });
  if ("wait" in result) {
    writeMatterWatch(committed, matterWatchOf(result.wait) ?? null, at);
  }
  return result;
}

/**
 * What follows an assignment `s` that ended:
 * - For a Matter (`s.matter_id`), ending a session releases compute only — the Matter owns its durable working
 *   document, waits, and open owner requests, so ending the session never wipes the Matter's watch or open cards.
 * - For a direct non-Matter task, withdraws its open cards cleanly on finish.
 */
export const clearEndedAssignmentWork = async (
  agentService: AgentService,
  s: Pick<AssignmentRow, "agent_id" | "id" | "matter_id">
): Promise<void> => {
  await withdrawOpenRequests(agentService.db, s, "its agent finished", {
    isKeepingDeliveredMatter: Boolean(s.matter_id),
  });
};

/** Clears matter `matterId`'s watch now: its worker works it no more. */
export const clearWatchOf = (matterId: string): void => {
  writeMatterWatch({ matter_id: matterId }, null, clock());
};

/**
 * The one end of an assignment `s` with `outcome` (its agent ended when it has no other open): its row closed, its
 * events given back and its matter's lease released in one transaction (`closeOpenAssignment`), then what follows it
 * (`clearEndedAssignmentWork`). The turn it ran in ends by itself; the tick's close also stops it (`closeAssignment`).
 */
export const endAssignment = async (
  agentService: AgentService,
  s: Pick<AssignmentRow, "agent_id" | "id" | "matter_id">,
  outcome: string
): Promise<void> => {
  runAgentServiceTransaction(agentService.db, () => {
    closeOpenAssignment(agentService.db, s.id, { outcome });
    markTurnHeard(agentService.db, s, "finished");
  });
  await clearEndedAssignmentWork(agentService, s);
};

/** Stops the agent service's own run of agent `id`'s open turn (`turn`, read before whatever closes it), if it has one (`Runtime.stop`): every end, and his stop. A failure is logged. */
export async function stopOpenRun(
  agentService: AgentService,
  id: string,
  turn = openTurn(agentService.db, id)
) {
  revokeAgentTurnCredentials(id);
  if (!turn?.session) {
    return;
  }
  await runtimeFor(agentService, agentOf(agentService.db, id)?.runtime ?? "")
    ?.stop(turn.session)
    .catch((error: unknown) =>
      log("agent-service.runtime", {
        agent: id,
        ...errorOf(error),
        ok: false,
        what: "stop",
      })
    );
}

/**
 * Commits agent `a`'s home (`agentHomeOf`) and its assignment `s`'s folder in his agents repo (`agentService.agentsRepo`) after
 * a turn: in code, never left to the agent. A failure is logged, never fatal.
 */
export function commitAgentFiles(a: AgentRow, s: AssignmentRow) {
  const repo = settings().agentService?.agentsRepo;
  if (!repo) {
    return;
  }
  const paths = [
    agentHomeOf(repo, a),
    dirname(resolveNotesPath(s.notes_path)),
  ].flatMap((p) => {
    const inRepo = p ? pathInside(repo, p) : null;
    return inRepo === null ? [] : [inRepo || "."];
  });
  try {
    commitPaths(
      repo,
      [...new Set(paths)],
      `agent service: ${a.id}'s turn on ${s.id}`
    );
  } catch (error) {
    log("agent-service.runtime", {
      agent: a.id,
      ...errorOf(error),
      ok: false,
      what: "commit",
    });
  }
}

/**
 * Updates the durable working Markdown document:
 * - For a Matter (`s.matter_id`), writes `body` directly onto the Matter in `matter-log.jsonl` (single source of
 *   truth shared by `read_matter` and fresh agent sessions, deletion-safe and revision-tracked).
 * - For a direct non-Matter task, updates its local task note.
 */
export function replaceMatterWorkNotes(
  agentService: AgentService,
  s: AssignmentRow,
  text: string,
  opts: { expectedRevision?: number; opId?: string } = {}
) {
  if (!didWriteStoredMatterBody(s, text, opts) && s.notes_path) {
    const path = resolveNotesPath(s.notes_path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  markTurnHeard(agentService.db, s);
}

/**
 * Writes the one ledger ask that hands his words `said` to open assignment `place` under `ref` (idempotent on `ref`),
 * and records it in `told_work` when tied to a thread entry. Returns the ask's id.
 */
export function tellAssignment(
  agentService: AgentService,
  place: string,
  said: string,
  { entry, kind, ref }: { entry?: number; kind?: HandedKind; ref: string }
) {
  const subjectRef = currentSubjectOf(agentService.db, place)?.ref;
  const line = recordAsk(
    { at: clock().toISOString(), quote: said, ref },
    {
      agent: AGENT_SERVICE_ID,
      to: place,
      ...(subjectRef !== undefined && { subjectRef }),
      ...(entry !== undefined && { entry, kind }),
    },
    "connector",
    "his words through Tell Life to one agent"
  );
  if (
    requestedWorkSince() !== undefined &&
    line.after.subjectRef !== subjectRef
  ) {
    throw new Error(
      "The assignment’s subject changed before this handoff was retried."
    );
  }
  recordToldWork(agentService.db, line);
  return line.id;
}
