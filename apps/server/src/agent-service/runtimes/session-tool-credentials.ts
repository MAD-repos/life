import { createHmac, randomBytes } from "node:crypto";
import { join } from "node:path";
import type { SessionToolCredentials } from "../../../../claude-plugin/agent-tool-wire";
import {
  agentToolUrlsOf,
  SESSION_ID,
} from "../../../../claude-plugin/agent-tool-wire";
import { SECRET_DIRS, same, secretIn, writePrivate } from "../../core/secret";
import { AGENT_TOOL_PORT } from "../../host/connector/connector-http";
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
  readonly subjectId?: string | null;
  readonly turnId: number;
}

const grantsByKey = new Map<string, TurnCredentialGrant>();
const keyByTurnId = new Map<number, string>();

/** Mints a fresh revocable turn token bound strictly to `(turnId, agentId, assignmentId, subjectId)`. */
export function issueTurnCredential(input: {
  agentId: string;
  assignmentId: string;
  subjectId?: string | null;
  turnId: number;
}): TurnCredentialGrant {
  revokeTurnCredential(input.turnId);
  const key = `${TURN_CREDENTIAL_PREFIX}${randomBytes(TURN_TOKEN_BYTES).toString("hex")}`;
  const grant: TurnCredentialGrant = { ...input, key };
  grantsByKey.set(key, grant);
  keyByTurnId.set(input.turnId, key);
  return grant;
}

/** Immediately revokes any turn-scoped credential for `turnId`. */
export function revokeTurnCredential(turnId: number): void {
  const existing = keyByTurnId.get(turnId);
  if (existing !== undefined) {
    keyByTurnId.delete(turnId);
    grantsByKey.delete(existing);
  }
}

/** Immediately revokes every turn-scoped credential currently held by `agentId`. */
export function revokeAgentTurnCredentials(agentId: string): void {
  const matching = [...grantsByKey.entries()].filter(
    ([, grant]) => grant.agentId === agentId
  );
  for (const [key, grant] of matching) {
    grantsByKey.delete(key);
    keyByTurnId.delete(grant.turnId);
  }
}

/** The active turn-scoped credential minted for `turnId`, if still valid. */
export function activeTurnCredentialOf(
  turnId: number
): TurnCredentialGrant | undefined {
  const key = keyByTurnId.get(turnId);
  return key === undefined ? undefined : grantsByKey.get(key);
}

/** Verifies bearer token `given` as a live turn-scoped credential for `agentId`; undefined if unknown, wrong agent, or revoked. */
export function verifyTurnCredential(
  agentId: string,
  given: string
): TurnCredentialGrant | undefined {
  if (!given.startsWith(TURN_CREDENTIAL_PREFIX)) {
    return undefined;
  }
  const grant = grantsByKey.get(given);
  if (!(grant && grant.agentId === agentId && same(given, grant.key))) {
    return undefined;
  }
  return grant;
}

/** The derived manual-session key of agent `id`'s agent tool server (for Continue on your Mac plugin files). */
export const keyOf = (id: string) =>
  createHmac("sha256", secretIn("agentServiceKey")).update(id).digest("hex");

/** Where agent `id`'s session reaches its agent tool server, and the bearer key it shows (`token` for a managed turn, else manual key). */
export const agentToolConnectionOf = (id: string, token?: string) => ({
  key: token ?? keyOf(id),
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
