import { randomBytes } from "node:crypto";
import { log } from "../../../core/log";
import { errorOf } from "../../../core/log-line";
import { same } from "../../../core/secret";
import type { T3ToolDoor } from "./t3-tool-wire";
import { T3_TOOL_DOORS } from "./t3-tool-wire";

// Which turn's tools a thread's tool bridge may claim (the embedded T3's per-turn authority, plan step 1.3): T3 hands
// no turn identity to an MCP server and keeps a warm thread's MCP config between turns
// (`plan/2026-12-18-t3-cutover/connection.md`), so Life's two tool
// servers reach a T3 agent through a stdio bridge (`t3-tool-shim.ts`) that T3 configures once and starts afresh each
// time it loads a thread (`T3CODE_THREAD_ID` in its environment). Before each turn the runtime arms its thread with
// that turn's revocable credential (`session-tool-credentials.ts`); the bridge the turn's load starts claims it once
// per door, by the bridge secret only Life and T3's MCP settings hold, and keeps it for its life. Between turns the
// runtime unloads the thread (`provider-session.detach`), so the next turn's bridge is a new process; an old bridge
// that outlives its turn still holds the old, revoked credential and gets 401, never the new one. In memory only: a
// Life restart restarts T3 (its child) and every bridge with it.
//
// A thread the agent delegated to (T3's own `delegate_task`) is never armed: T3 makes it its parent's `subagent`
// (`lineage`) and gives it the parent's tool bridges under its own thread id. Its bridge claims the armed thread its
// `subagent` lineage leads to: that turn's credential, the same power, its acts and refusals the root turn's; once
// that turn is disarmed or its credential revoked, the child has nothing. A lineage T3 can't answer refuses.

interface Armed {
  agentId: string;
  /** The doors each delegated thread under this arming claimed. */
  children: Map<string, Set<T3ToolDoor>>;
  claimed: Set<T3ToolDoor>;
  key: string;
  pi?: object;
}

/** A thread's lineage in T3 (`OrchestrationV2AppThreadLineage`), as far as a claim reads it. */
export interface T3Lineage {
  parentThreadId: string | null;
  relationshipToParent: string | null;
}

/** This process's bridge secret, written into T3's MCP settings at each launch. */
const BRIDGE_SECRET = randomBytes(32).toString("hex");
export const t3BridgeSecret = () => BRIDGE_SECRET;

/** Delegation deeper than this claims nothing. */
const MAX_DEPTH = 8;

const armed = new Map<string, Armed>();
let readLineage:
  | ((threadId: string) => Promise<T3Lineage | undefined>)
  | undefined;

/** How claims read a thread's lineage: the running T3's client (`T3Client.projection`), none while T3 is down. */
export function readT3LineageWith(
  read: ((threadId: string) => Promise<T3Lineage | undefined>) | undefined
) {
  readLineage = read;
}

/** Arms thread `threadId` for one turn: agent `agentId`'s credential `key`, each door claimable once. Replaces any earlier arming. */
export function armT3Tools(
  threadId: string,
  agentId: string,
  key: string,
  pi?: object
) {
  armed.set(threadId, {
    agentId,
    children: new Map(),
    claimed: new Set(),
    key,
    pi,
  });
}

/** Disarms thread `threadId`: nothing more is claimed on it (a bridge that claimed keeps its credential, revoked apart). */
export function disarmT3Tools(threadId: string) {
  armed.delete(threadId);
}

/** Thread `threadId`'s lineage, none when T3 can't answer (logged: the claim fails closed). */
async function readThreadLineage(
  threadId: string
): Promise<T3Lineage | undefined> {
  try {
    return await readLineage?.(threadId);
  } catch (error) {
    log("agent-service.runtime", {
      thread: threadId,
      what: "t3.lineage_unread",
      ...errorOf(error),
    });
    return undefined;
  }
}

/** The armed thread `threadId`'s `subagent` lineage leads to; none past `MAX_DEPTH`, off that lineage, or unread. */
async function readArmedRoot(
  threadId: string,
  depth = 0
): Promise<string | undefined> {
  const lineage =
    depth < MAX_DEPTH ? await readThreadLineage(threadId) : undefined;
  const parent = lineage?.parentThreadId;
  if (lineage?.relationshipToParent !== "subagent" || !parent) {
    return undefined;
  }
  return armed.has(parent) ? parent : readArmedRoot(parent, depth + 1);
}

/**
 * Bridge `door`'s claim on thread `threadId` with `secret`: the armed agent and its credential, once per door per
 * arming; a delegated thread's, its armed root's, once per door per child; none for a wrong secret, a thread neither
 * armed nor delegated from an armed one, or a door already claimed (a second bridge never gets the turn).
 */
export async function claimT3Tools(
  threadId: string,
  door: string,
  secret: string
): Promise<{ agentId: string; door: T3ToolDoor; key: string } | undefined> {
  const d = T3_TOOL_DOORS.find((x) => x === door);
  if (!same(secret, BRIDGE_SECRET) || d === undefined) {
    return;
  }
  const own = armed.get(threadId);
  const root = own ? threadId : await readArmedRoot(threadId);
  // Read again after the lineage: the root may have been disarmed or re-armed meanwhile.
  const a = root === undefined ? undefined : armed.get(root);
  if (a === undefined) {
    return;
  }
  const claimed =
    root === threadId ? a.claimed : (a.children.get(threadId) ?? new Set());
  if (claimed.has(d)) {
    return;
  }
  claimed.add(d);
  if (root !== threadId) {
    a.children.set(threadId, claimed);
  }
  return { agentId: a.agentId, door: d, key: a.key };
}

/** Only a managed Pi turn may hand its provider key and rules to its extension, once. */
export function claimPiTurn(thread: string, secret: string) {
  const a = armed.get(thread);
  if (!(a && same(secret, BRIDGE_SECRET))) {
    return;
  }
  const grant = a.pi;
  delete a.pi;
  return grant;
}
