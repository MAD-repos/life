import { randomBytes } from "node:crypto";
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

interface Armed {
  agentId: string;
  claimed: Set<T3ToolDoor>;
  key: string;
  pi?: object;
}

/** This process's bridge secret, written into T3's MCP settings at each launch. */
const BRIDGE_SECRET = randomBytes(32).toString("hex");
export const t3BridgeSecret = () => BRIDGE_SECRET;

const armed = new Map<string, Armed>();

/** Arms thread `threadId` for one turn: agent `agentId`'s credential `key`, each door claimable once. Replaces any earlier arming. */
export function armT3Tools(
  threadId: string,
  agentId: string,
  key: string,
  pi?: object
) {
  armed.set(threadId, { agentId, claimed: new Set(), key, pi });
}

/** Disarms thread `threadId`: nothing more is claimed on it (a bridge that claimed keeps its credential, revoked apart). */
export function disarmT3Tools(threadId: string) {
  armed.delete(threadId);
}

/**
 * Bridge `door`'s claim on thread `threadId` with `secret`: the armed agent and its credential, once per door per
 * arming; none for a wrong secret, an unarmed thread or a door already claimed (a second bridge never gets the turn).
 */
export function claimT3Tools(
  threadId: string,
  door: string,
  secret: string
): { agentId: string; door: T3ToolDoor; key: string } | undefined {
  if (!same(secret, BRIDGE_SECRET)) {
    return undefined;
  }
  const a = armed.get(threadId);
  const d = T3_TOOL_DOORS.find((x) => x === door);
  if (a === undefined || d === undefined || a.claimed.has(d)) {
    return undefined;
  }
  a.claimed.add(d);
  return { agentId: a.agentId, door: d, key: a.key };
}

/** Only a managed Pi turn may hand its provider key and rules to its extension, once. */
export function claimPiTurn(thread: string, secret: string) {
  const a = armed.get(thread);
  if (!(a && same(secret, BRIDGE_SECRET))) {
    return undefined;
  }
  const grant = a.pi;
  delete a.pi;
  return grant;
}
