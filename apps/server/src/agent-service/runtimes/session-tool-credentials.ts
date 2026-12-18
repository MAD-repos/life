import type { Database } from "bun:sqlite";
import { createHmac, randomBytes } from "node:crypto";
import { agentToolUrlsOf } from "../../../../claude-plugin/agent-tool-wire";
import { same, secretIn } from "../../core/secret";
import { newTraceId } from "../../core/trace";
import { AGENT_TOOL_PORT } from "../../host/connector/connector-http";
import type { AgentPower } from "./contract";

// Each registered agent's tool-server credentials:
// 1. Managed turns started by the agent service receive an ephemeral random turn token (`trn_<hex>`) bound to
//    `(turnId, agentId, assignmentId, subjectId)` and revoked immediately when the turn settles, cancels, rolls back,
//    is taken over, or changes subject.
// 2. A session with no live turn grant (the main session's warm-up or compaction) uses the derived key
//    `HMAC(agentServiceKey, agentId)` (`keyOf`).

/** Prefix identifying a turn-scoped revocable bearer token (distinct from the derived key). */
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

/** The derived key of agent `id`'s agent tool server, for a session with no live turn grant. */
export const keyOf = (id: string) =>
  createHmac("sha256", secretIn("agentServiceKey")).update(id).digest("hex");

/** Where agent `id`'s session reaches its agent tool server, and the bearer key it shows (`token` for a managed turn, else the derived key). */
export const agentToolConnectionOf = (
  id: string,
  token?: string,
  traceId?: string
) => ({
  key: token ?? keyOf(id),
  ...(traceId ? { traceId } : {}),
  url: agentToolUrlsOf(`http://127.0.0.1:${AGENT_TOOL_PORT}`, id).mcp,
});
