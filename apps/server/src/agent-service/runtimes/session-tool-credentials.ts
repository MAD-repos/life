import type { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { same } from "../../core/secret";
import { newTraceId } from "../../core/trace";
import { AGENT_TOOL_PORT } from "../../host/connector/connector-http";
import { agentToolUrlsOf } from "../registered-agent-tools/agent-tool-wire";
import type { AgentPower } from "./contract";

// Each managed turn's tool-server credential:
// Managed turns started by the agent service receive an ephemeral random turn token (`trn_<hex>`) bound to
// `(turnId, agentId, assignmentId, subjectId)` and revoked immediately when the turn settles, cancels, rolls back,
// or changes subject. Only a live `trn_` credential arms the embedded T3 bridge (`t3-runtime.ts`) and authenticates
// against the agent tool server.

/** Prefix identifying a turn-scoped revocable bearer token, the only credential the agent tool server accepts. */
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

/** Where agent `id`'s session reaches its agent tool server, and its live turn bearer token (`""` when no turn is claimed, which arms nothing). */
export const agentToolConnectionOf = (
  id: string,
  token?: string,
  traceId?: string
) => ({
  key: token ?? "",
  ...(traceId ? { traceId } : {}),
  url: agentToolUrlsOf(`http://127.0.0.1:${AGENT_TOOL_PORT}`, id).mcp,
});
