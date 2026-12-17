import type { AssignmentRow } from "../../agent-service-reads/agent-service-read";
import { handedCountOf } from "../../agent-service-reads/agent-service-read";
import { requestedWakeOf } from "../../agent-service-reads/requested-work";
import { MATTER_WOKE } from "../../host/matters/matter-waits";
import type { AgentService } from "../store/agent-service-writes";
import { isUnaskedReplyAssignmentOf } from "./arrival-route";
import { readIsHeld, wakingEventsOf } from "./wake-rule";

/**
 * Whether assignment `s` holds news of its matter no turn was handed, as an unknown sender's message a full-power turn
 * may not be told (`steerRunningTurns`). It stays open for its next turn: the matter is already marked delivered, so
 * closing it would lose the news.
 */
export const isHoldingNews = (
  db: AgentService["db"],
  s: AssignmentRow
): boolean => {
  if (isUnaskedReplyAssignmentOf(s)) {
    return false;
  }
  const news = wakingEventsOf(
    requestedWakeOf(db, s).events,
    readIsHeld()(s)
  ).filter((e) => e.name === MATTER_WOKE);
  return (
    news.length > 0 &&
    db
      .query(
        `select 1 from event where rowid in (select value from json_each(?)) and consumed_at is null and dropped_at is null and ${handedCountOf("event")} = 0`
      )
      .get(JSON.stringify(news.map((e) => e.rowid))) !== null
  );
};
