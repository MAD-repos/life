import type { Database } from "bun:sqlite";
import { createHmac, randomBytes } from "node:crypto";
import { join } from "node:path";
import type { SessionToolCredentials } from "../../../../claude-plugin/agent-tool-wire";
import {
  agentToolUrlsOf,
  SESSION_ID,
} from "../../../../claude-plugin/agent-tool-wire";
import { SECRET_DIRS, same, secretIn, writePrivate } from "../../core/secret";
import { newTraceId } from "../../core/trace";
import { AGENT_TOOL_PORT } from "../../host/connector/connector-http";
import type { AgentPower } from "./contract";
import { SEND_GUARD_HOOK } from "./send-guard";

// Each registered agent's tool-server credentials:
// 1. Managed turns started by the agent service receive an ephemeral random turn token (`trn_<hex>`) bound to
//    `(turnId, agentId, assignmentId, subjectId)` and revoked immediately when the turn settles, cancels, rolls back,
//    is taken over, or changes subject.
// 2. Manual owner-opened Mac sessions (Continue on your Mac) use the derived key `HMAC(agentServiceKey, agentId)`
//    stored in `<session ref>.json` for the Life plugin (`writeSessionToolCredentialFile`).

/** Prefix identifying a turn-scoped revocable bearer token (distinct from a manual session key). */
export const TURN_CREDENTIAL_PREFIX = "trn_";
const TURN_TOKEN_BYTES = 32;

/** A revocable in-memory credential bound to one claimed agent service turn and its subject. */
export interface TurnCredentialGrant {
  readonly agentId: string;
  readonly assignmentId: string;
  readonly key: string;
  /** What the turn may do, read once as it is claimed (`readAssignmentPower`): its session's tool shape and its agent tool server's role. */
  readonly power: AgentPower;
  readonly subjectId?: string | null;
  readonly traceId: string;
  readonly turnId: number;
}

// A turn ID is unique only inside the service database that claimed it.
const grants = new WeakMap<Database, Map<number, TurnCredentialGrant>>();

export function issueTurnCredential(
  db: Database,
  input: Omit<TurnCredentialGrant, "key" | "traceId"> & { traceId?: string }
): TurnCredentialGrant {
  const turns = grants.get(db) ?? new Map<number, TurnCredentialGrant>();
  const key = `${TURN_CREDENTIAL_PREFIX}${randomBytes(TURN_TOKEN_BYTES).toString("hex")}`;
  const grant: TurnCredentialGrant = {
    ...input,
    key,
    traceId: input.traceId ?? newTraceId(),
  };
  turns.set(input.turnId, grant);
  grants.set(db, turns);
  return grant;
}

/** Sets turn `turnId`'s power on its live credential (its key unchanged), read once it was claimed; none once revoked. */
export const setTurnCredentialPower = (
  db: Database,
  turnId: number,
  power: AgentPower
): void => {
  const turns = grants.get(db);
  const grant = turns?.get(turnId);
  if (turns && grant) {
    turns.set(turnId, { ...grant, power });
  }
};

export function revokeTurnCredential(db: Database, turnId: number): void {
  grants.get(db)?.delete(turnId);
}

export function revokeAgentTurnCredentials(
  db: Database,
  agentId: string
): void {
  const turns = grants.get(db);
  if (!turns) {
    return;
  }
  for (const [id, grant] of turns) {
    if (grant.agentId === agentId) {
      turns.delete(id);
    }
  }
}

export function activeTurnCredentialOf(
  db: Database,
  turnId: number
): TurnCredentialGrant | undefined {
  return grants.get(db)?.get(turnId);
}

export function verifyTurnCredential(
  db: Database,
  agentId: string,
  given: string
): TurnCredentialGrant | undefined {
  const active = grants.get(db)?.values() ?? [];
  for (const grant of active) {
    if (grant.agentId === agentId && same(given, grant.key)) {
      return grant;
    }
  }
  return undefined;
}

/** The derived manual-session key of agent `id`'s agent tool server (for Continue on your Mac plugin files). */
export const keyOf = (id: string) =>
  createHmac("sha256", secretIn("agentServiceKey")).update(id).digest("hex");

/** Where agent `id`'s session reaches its agent tool server, and the bearer key it shows (`token` for a managed turn, else manual key). */
export const agentToolConnectionOf = (
  id: string,
  token?: string,
  traceId?: string
) => ({
  key: token ?? keyOf(id),
  ...(traceId ? { traceId } : {}),
  url: agentToolUrlsOf(`http://127.0.0.1:${AGENT_TOOL_PORT}`, id).mcp,
});

/**
 * The agent tool server files: one per session of an agent, `<session ref>.json`, beside the agent service's key and as private (0600): its
 * agent's agent tool server (`{ agent, key, url, matcher }`, the send guard's tool matcher), which the Life plugin reads in a session
 * he opens himself (`apps/claude-plugin/hooks/session-tools.ts`). Derived from the agent service's key: deleting one loses nothing, the
 * agent tool server rewrites them all at its start (`startAgentToolServer`); a secret, never exported (`SECRET_DIRS`).
 */
export const SESSION_TOOL_CREDENTIALS_DIR = SECRET_DIRS.sessionToolCredentials;
/** Writes the session credential file of agent `agent`'s session `ref` (`SESSION_TOOL_CREDENTIALS_DIR`); a ref no file can be named by gets none. */
export function writeSessionToolCredentialFile(
  agent: string,
  ref: string,
  dir = SESSION_TOOL_CREDENTIALS_DIR
) {
  if (!SESSION_ID.test(ref)) {
    return;
  }
  const agentToolConnection: SessionToolCredentials = {
    agent,
    ...agentToolConnectionOf(agent),
    matcher: SEND_GUARD_HOOK.matcher,
  };
  writePrivate(join(dir, `${ref}.json`), JSON.stringify(agentToolConnection));
}
