import { join } from "node:path";
import { clock } from "../../core/clock";
import { digest } from "../../core/hash";
import { isOwnLife } from "../../core/platform";
import { notDone } from "../../core/refused";
import { expand, settings } from "../../core/settings";
import { briefText } from "../../models/prompt-parts";
import { LIFE_WORK_MODELS } from "../../models/runtime-auth";
import type { AgentService } from "../store/agent-service-writes";
import { runAgentServiceTransaction } from "../store/agent-service-writes";
import {
  insertLifeWorkHandoff,
  recordLifeWorkOutcome,
  upsertLifeWorkFollow,
} from "../store/thread-writes";
import type { T3 } from "./t3-seat";
import { startT3Thread, t3Of } from "./t3-seat";

// Privacy: the report goes to his local T3 and the provider he chose. Unset agentService.lifeWork to disable.
// Old core/ui values still enable it but never select a destination.
export const readLifeWork = (isOwn = isOwnLife()) =>
  isOwn ? settings().agentService?.lifeWork : undefined;

export const lifeWorkOpeningOf = (lifeWorkId: string): string =>
  briefText("life-work-opening.v3", [], { lifeWorkId });

const lifeWorkIdOf = (key: string) => `lw_${digest("sha256", key, 10)}`;

const lifeRepoOf = (): string => {
  const root = settings().reposFolder;
  if (!root) {
    throw notDone("Set the repositories folder for Life work.");
  }
  return join(expand(root), "life");
};

/** Reserve before launch, even across restarts. T3 might have started work despite a lost reply. */
export const delegateLifeChangeToT3 = async (
  { db }: AgentService,
  report: {
    entry: number;
    provider: keyof typeof LIFE_WORK_MODELS;
    brief: string;
    what: string;
  },
  work = readLifeWork(),
  { t3 = t3Of(), folder }: { t3?: T3; folder?: string } = {}
): Promise<{ id: string; thread: string }> => {
  if (!work) {
    throw notDone("Life work is off.");
  }
  const { entry, provider, brief, what } = report;
  const key = `life-work:${entry}`;
  const id = lifeWorkIdOf(key);
  const first = db
    .query<{ error: string | null; thread: string }, [string]>(
      "select thread, error from life_work_handoff where key = ?"
    )
    .get(key);
  if (first) {
    if (first.error) {
      throw notDone(first.error);
    }
    return { id, thread: first.thread };
  }
  const repo = folder ?? lifeRepoOf();
  const handedAt = clock().toISOString();
  const error = `T3 did not confirm the ${provider} thread. Check T3 before starting another.`;
  insertLifeWorkHandoff(db, { error, handedAt, key, thread: "" });
  let thread: string;
  try {
    thread = await startT3Thread(
      t3,
      LIFE_WORK_MODELS[provider],
      repo,
      `life/${id}`,
      `${lifeWorkOpeningOf(id)}\n\n${brief}`,
      what
    );
    if (typeof thread !== "string" || thread.trim().length === 0) {
      throw notDone(error);
    }
  } catch (cause) {
    throw notDone(error, { cause });
  }
  runAgentServiceTransaction(db, () => {
    recordLifeWorkOutcome(db, key, thread);
    upsertLifeWorkFollow(db, { askedAt: handedAt, entry, id, what });
  });
  return { id, thread };
};
