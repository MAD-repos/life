import type { AgentRow } from "../../agent-service-reads/agent-service-read";
import { agentOf } from "../../agent-service-reads/agent-service-read";
import {
  parkedBeforeOf,
  runtimeWordOf,
  shortNameOf,
  unfinishedMoves,
} from "../../agent-service-reads/move-read";
import { briefText } from "../../models/prompt-parts";
import type { AgentService } from "../store/agent-service-writes";

// What a move's or a return's new holder is told (`agent-moves.ts` runs the move): its lines from Life's own record.

/**
 * One line an agent is told of a move (`prompts/move-lines.v1.md`): its part, `link` (a session's) joined when there is
 * one through `linkPart`. Every move's and return's last line is `workspaceFirst`: where it works in files, what is there
 * beats what it was told (Cindy's handoff).
 */
const moveLineOf = (
  part: string,
  fills: Record<string, string>,
  link?: string | null,
  linkPart = "lastSession"
) =>
  briefText("move-lines.v1", link ? [part, linkPart] : [part], {
    ...fills,
    ...(link ? { link } : {}),
  });

/**
 * What agent `to`'s first turn back on its home runtime after the fallback is told (`returnFromFallbacks`): which
 * runtime ran it meanwhile (unless that is its runtime now: a second fallback) and that session's link; none on any
 * other turn.
 */
function returnedLinesOf(agentService: AgentService, to: AgentRow) {
  const parked = to.session ? null : parkedBeforeOf(agentService.db, to.id);
  if (!parked) {
    return [];
  }
  // A second fallback parks a session on the runtime it runs on now: no "back on it" line.
  return [
    ...(parked.runtime === to.runtime
      ? []
      : [
          moveLineOf(
            "backHome",
            {
              from: runtimeWordOf(parked.runtime),
              runtime: runtimeWordOf(to.runtime),
            },
            parked.link
          ),
        ]),
    moveLineOf("workspaceFirst", {}),
  ];
}

/** What holder `to`'s turn is told of a move or a return: move `ask`'s handover while its first turn hasn't begun, else the first turn back from the fallback (`returnedLinesOf`). */
export function movedLinesOf(
  agentService: AgentService,
  ask: string | null,
  to: AgentRow
) {
  const { db } = agentService;
  if (!ask) {
    return returnedLinesOf(agentService, to);
  }
  const m = unfinishedMoves(db).find((x) => x.ask === ask);
  const from = m && agentOf(db, m.agent_id);
  if (!(m && from)) {
    return [];
  }
  const line = m.assignment_id
    ? moveLineOf(
        "moved",
        { from: shortNameOf(from), runtime: runtimeWordOf(from.runtime) },
        from.link,
        "movedLink"
      )
    : moveLineOf(
        "runtimeSwitched",
        {
          from: runtimeWordOf(m.from_runtime ?? ""),
          runtime: runtimeWordOf(m.to_runtime ?? ""),
        },
        m.from_link
      );
  return [line, moveLineOf("workspaceFirst", {})];
}

/** A matter move's new holder's brief: the agent it moved from, `from`, and the matter's `name`. */
export const movedBriefOf = (from: string, name: string) =>
  moveLineOf("movedBrief", { from, name });
