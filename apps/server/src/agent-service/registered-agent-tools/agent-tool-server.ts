import { createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  agentToolUrlsOf,
  DOOR_PATH,
  parseGuardBody,
  parseSpend,
} from "../../../../claude-plugin/agent-tool-wire";
import {
  agentOf,
  assignmentOf,
  openTurn,
  turnOf,
} from "../../agent-service-reads/agent-service-read";
import { clock, MIN } from "../../core/clock";
import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import { same } from "../../core/secret";
import {
  newTraceId,
  parseTraceId,
  recordSpan,
  TRACE_HEADER,
} from "../../core/trace";
import {
  AGENT_TOOL_PORT,
  MAIN_SESSION_PATH,
  text,
} from "../../host/connector/connector-http";
import { localAdmission } from "../../host/connector/local-key";
import type { LifeServer } from "../../host/http/mcp-tool";
import type { MainSessionLine } from "../../wire/main-session-wire";
import { isAskOf, MainSessionAsk } from "../../wire/main-session-wire";
import {
  askLife,
  keepMainSession,
  reactToEntry,
  STOP_NEEDS_KEY,
  stopMainSession,
} from "../main-session/main-session";
import { askSiriSession } from "../main-session/siri-session";
import { spendingStopInTurn } from "../owner-requests/spending-stop";
import { isReadingThisLife } from "../runtimes/connector-reads";
import type { SendFacts } from "../runtimes/send-guard";
import { sendRefusalOf } from "../runtimes/send-guard";
import { readSendFacts } from "../runtimes/send-guard-env";
import type { TurnCredentialGrant } from "../runtimes/session-tool-credentials";
import {
  activeTurnCredentialOf,
  keyOf,
  revokeTurnCredential,
  TURN_CREDENTIAL_PREFIX,
  verifyTurnCredential,
} from "../runtimes/session-tool-credentials";
import { T3_RUNTIMES } from "../runtimes/t3/t3-runtime";
import { claimPiTurn, claimT3Tools } from "../runtimes/t3/t3-tool-claims";
import {
  T3_CLAIM_PATH,
  T3_OWNER_PAIRING_PATH,
} from "../runtimes/t3/t3-tool-wire";
import type { AgentService } from "../store/agent-service-writes";
import { readsServerOf, registeredAgentToolServer } from "./agent-tool-mcp";
import { isReadsOnlyAgent } from "./registered-agent-tool";

// The agent tool server (the agent service spec, 5.2): the agent service's HTTP server for its registered agents, on loopback only, at `/mcp/<agt_…>`
// (its MCP tools in `agent-tool-mcp.ts`). An agent is known by its key alone, `HMAC(agentServiceKey, its id)` (`session-tool-credentials.ts`):
// derived, given to the sessions the agent service starts in the runtime's environment. Its other path is the main session's
// (`MAIN_SESSION_PATH`, `main-session.ts`), for the connector, by the local key. It is the one MCP bridge of the
// sessions the agent service starts: their agent tool server and the connector's reads (`READS_SERVER`), on every runtime alike.

const BEARER = /^Bearer /;
const READS_IDLE_S = 60;
const MCP_IDLE_S = 130;

const FACTS_FOR_MS = 10 * MIN;
let facts: { at: number; facts: SendFacts } | undefined;

/** The send guard's facts, read again every `FACTS_FOR_MS`: reading Mail on every guarded call would slow each one. */
function guardFacts() {
  if (!facts || clock().getTime() - facts.at > FACTS_FOR_MS) {
    facts = { at: clock().getTime(), facts: readSendFacts() };
  }
  return facts.facts;
}

/** The main session's admission, built once (`keyRefusal` reads the key once): loopback `Host`, no `Origin`, the local key. */
let admission: ReturnType<typeof localAdmission> | undefined;
const admissionOf = () => {
  admission ??= localAdmission();
  return admission;
};

/**
 * His words to the main session (`MAIN_SESSION_PATH`), from the connector, by the local key: a POST of `MainSessionAsk`.
 * With words, its lines as NDJSON, the last its `answer`, the request never timed out while it runs; with none, his
 * Stop, his reaction to an entry, or his presence (the session kept open): `{done}` and why not.
 */
async function mainSessionFetch(
  agentService: AgentService,
  req: Request,
  server?: Pick<Bun.Server<undefined>, "timeout">
) {
  const refused = await admissionOf()(req);
  if (refused) {
    return refused;
  }
  if (req.method !== "POST") {
    return text("POST only", 405);
  }
  const ask = MainSessionAsk.safeParse(await req.json().catch(() => null));
  if (!ask.success) {
    return text("not an ask", 400);
  }
  if (!isAskOf(ask.data)) {
    const { react, stop } = ask.data;
    let why: string | undefined;
    if (stop) {
      why =
        ask.data.key === undefined
          ? STOP_NEEDS_KEY
          : await stopMainSession(agentService, ask.data.key);
    } else if (react) {
      why = reactToEntry(agentService, react.entry, react.with);
    } else {
      why = await keepMainSession(agentService);
    }
    return Response.json({ done: (why ?? "") === "", why });
  }
  server?.timeout(req, 0);
  const encoder = new TextEncoder();
  const left = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    cancel: () => left.abort(),
    async start(c) {
      const say = (l: MainSessionLine) => {
        try {
          c.enqueue(encoder.encode(`${JSON.stringify(l)}\n`));
        } catch {
          // The connector went: the turn runs on, and a retry under its key hears it.
        }
      };
      const { matter, siri } = ask.data;
      say({
        // Siri's go to the session that only reads. All other asks (including on a matter screen, with or without files or an active worker) go through Ask Life.
        answer: siri
          ? await askSiriSession(agentService, ask.data)
          : await askLife(
              agentService,
              matter
                ? { ...ask.data, screen: ask.data.screen ?? { open: matter } }
                : ask.data,
              say,
              left.signal
            ),
        kind: "answer",
      });
      try {
        c.close();
      } catch {
        // already closed by the connector
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson" },
  });
}

/** A bridge's claim, as it asks. */
const T3_CLAIM = z.object({
  door: z.string(),
  secret: z.string(),
  thread: z.string(),
});

/**
 * A T3 thread's tool bridge claiming its turn (`t3-tool-claims.ts`): `{ door, secret, thread }` by POST, with no
 * `Origin` (no page asks); the door's address and the armed turn's credential, once, else 401.
 */
async function t3ClaimFetch(req: Request) {
  if (req.method !== "POST" || req.headers.get("origin") !== null) {
    return text("unauthorized", HTTP_UNAUTHORIZED);
  }
  const body = await bodyOf(req, (v) => T3_CLAIM.safeParse(v).data);
  if (body?.door === "pi") {
    const grant = claimPiTurn(body.thread, body.secret);
    return grant
      ? Response.json(grant)
      : text("unauthorized", HTTP_UNAUTHORIZED);
  }
  const c =
    body === undefined
      ? undefined
      : claimT3Tools(body.thread, body.door, body.secret);
  log("agent-service.runtime", {
    agent: c?.agentId,
    door: body?.door.slice(0, 10),
    ok: c !== undefined,
    what: "t3.tools_claimed",
  });
  if (!c) {
    return text("unauthorized", HTTP_UNAUTHORIZED);
  }
  return Response.json({
    key: c.key,
    // The door on this server, as the bridge reached it (loopback only: no `Origin`, and the server listens on 127.0.0.1).
    url: agentToolUrlsOf(new URL(req.url).origin, c.agentId)[c.door],
  });
}

/**
 * His own T3 app's one-use pairing credential for the embedded server (`T3_OWNER_PAIRING_PATH`), by the local key
 * (`T3_OWNER_PAIRING_SCOPES`), on loopback (the server listens on 127.0.0.1 alone). Starts the server if it isn't running.
 */
async function t3OwnerPairingFetch(req: Request) {
  const refused = await admissionOf()(req);
  if (refused) {
    return refused;
  }
  if (req.method !== "POST") {
    return text("POST only", 405);
  }
  try {
    return Response.json(await T3_RUNTIMES.ownerPairingCredential());
  } catch (error) {
    return text(
      `the embedded T3 server can't pair: ${errorOf(error).error}`,
      503
    );
  }
}

/** A request's JSON body parsed by the agent tool server's wire (`parse`), or none (no JSON, or not its shape). */
const bodyOf = async <T>(
  req: Request,
  parse: (v: unknown) => T | undefined
): Promise<T | undefined> => parse(await req.json().catch(() => undefined));

const HTTP_UNAUTHORIZED = 401;

/** `POST /spending/<agt_…>`: the spending stop's answer for agent `id`'s running turn, `{ usd }` billed so far. */
async function spendingFetch(
  agentService: AgentService,
  id: string,
  req: Request,
  grant?: TurnCredentialGrant
) {
  const spend = await bodyOf(req, parseSpend);
  if (spend === undefined) {
    return text("not a spend", 400);
  }
  const open = openTurn(agentService.db, id);
  if (
    grant === undefined &&
    open &&
    activeTurnCredentialOf(agentService.db, open.id)
  ) {
    return text("unauthorized", HTTP_UNAUTHORIZED);
  }
  return Response.json({
    stop: await spendingStopInTurn(agentService, id, spend.usd, grant?.turnId),
  });
}

/** Authenticates a bearer token for agent `id`: either a live turn-scoped grant (`trn_…`) or the derived agent key. */
function authenticateAgentRequest(
  agentService: AgentService,
  id: string,
  given: string
): { grant?: TurnCredentialGrant; ok: true } | { ok: false } {
  const a = agentOf(agentService.db, id);
  if (!a) {
    return { ok: false };
  }
  if (given.startsWith(TURN_CREDENTIAL_PREFIX)) {
    const grant = verifyTurnCredential(agentService.db, id, given);
    if (!grant) {
      return { ok: false };
    }
    const t = turnOf(agentService.db, grant.turnId);
    const s = assignmentOf(agentService.db, grant.assignmentId);
    if (
      !t ||
      t.ended_at !== null ||
      t.agent_id !== id ||
      t.assignment_id !== grant.assignmentId ||
      !s ||
      s.closed_at !== null ||
      (s.matter_id ?? undefined) !== (grant.subjectId ?? undefined)
    ) {
      revokeTurnCredential(agentService.db, grant.turnId);
      return { ok: false };
    }
    return { grant, ok: true };
  }
  // A reads-only role runs only on a live turn's claim: its derived agent key opens nothing.
  if (isReadsOnlyAgent(a)) {
    return { ok: false };
  }
  return same(given, keyOf(id)) ? { ok: true } : { ok: false };
}

/**
 * The agent tool server's requests, each with either that turn's revocable bearer token (`trn_…`) or that agent's
 * derived agent key (else 401, the same for an unknown agent, wrong key, or revoked turn):
 * `/mcp/<agt_…>`, its tools (`agent-tool-mcp.ts`); `/reads/<agt_…>`, the connector's reads and its shared writes' tool pages
 * (`readsServerOf`: no tool that writes is registered), on his own Life and a frozen copy only (`isReadingThisLife`); `POST /guard/<agt_…>`, the send guard's answer for one tool call (`{ refusal }`, null when
 * it may run); `POST /spending/<agt_…>`, `{ usd }` its running turn was billed so far, the spending stop's answer
 * (`{ stop }`, the line that ends the turn, null while under it: `spendingStopInTurn`). `MAIN_SESSION_PATH`, by the
 * local key (`mainSessionFetch`). 404 for any other path: none answers without a key.
 */
export function agentToolRequestHandler(
  agentService: AgentService,
  readFacts = guardFacts
) {
  const paths: Record<
    string,
    (req: Request, id: string, grant?: TurnCredentialGrant) => Promise<Response>
  > = {
    guard: async (req) => {
      const call = await bodyOf(req, parseGuardBody);
      return call === undefined
        ? text("not a call", 400)
        : Response.json({
            refusal: sendRefusalOf(call, readFacts()) ?? null,
          });
    },
    mcp: (req, id, grant) => {
      const traceId =
        grant?.traceId ??
        parseTraceId(req.headers.get(TRACE_HEADER)) ??
        newTraceId();
      return servedOnce(
        registeredAgentToolServer(agentService, id, grant),
        req,
        "registered-agent-tools",
        {
          agent: id,
          traceId,
          ...(grant ? { turn: String(grant.turnId) } : {}),
        }
      );
    },
    reads: async (req, id, grant) => {
      if (!isReadingThisLife()) {
        return text("not found", 404);
      }
      const traceId =
        grant?.traceId ??
        parseTraceId(req.headers.get(TRACE_HEADER)) ??
        newTraceId();
      const spanId = newTraceId();
      const started = performance.now();
      try {
        const res = await servedOnce(
          readsServerOf(agentService, id, grant),
          req,
          `reads:${id}`,
          {
            readsFor: id,
            traceId,
          }
        );
        recordSpan("agent-tool-server.reads", performance.now() - started, {
          counters: { status: res.status },
          ok: res.ok,
          spanId,
          traceId,
        });
        return res;
      } catch (error) {
        recordSpan("agent-tool-server.reads", performance.now() - started, {
          ok: false,
          spanId,
          traceId,
        });
        throw error;
      }
    },
    spending: (req, id, grant) => spendingFetch(agentService, id, req, grant),
  };
  return async (
    req: Request,
    server?: Pick<Bun.Server<undefined>, "timeout">
  ) => {
    const url = new URL(req.url);
    if (url.pathname === MAIN_SESSION_PATH) {
      return await mainSessionFetch(agentService, req, server);
    }
    if (url.pathname === T3_CLAIM_PATH) {
      return await t3ClaimFetch(req);
    }
    if (url.pathname === T3_OWNER_PAIRING_PATH) {
      return await t3OwnerPairingFetch(req);
    }
    const [, path, id] = DOOR_PATH.exec(url.pathname) ?? [];
    const serve = path && paths[path];
    if (!(serve && id)) {
      return text("not found", 404);
    }
    const given = req.headers.get("authorization")?.replace(BEARER, "") ?? "";
    const auth = authenticateAgentRequest(agentService, id, given);
    if (!auth.ok) {
      return text("unauthorized", 401);
    }
    // A cold inbox or matter read can wait on a shared projection for tens of seconds.
    // Keep only authenticated reads connected. Never replay a disconnected call.
    if (path === "reads") {
      server?.timeout(req, READS_IDLE_S);
    }
    // A signed-in site's save reads up to 10 MiB back from its page (`read_signed_in_site`, `USE_MS`).
    if (path === "mcp") {
      server?.timeout(req, MCP_IDLE_S);
    }
    return await serve(req, id, auth.grant);
  };
}

/**
 * One MCP request served by `server`, built for it (its tools read live settings), as `clientId` with `extra`; the
 * server closed once the response's body ends, its reader goes (Bun calls no `flush` on a cancel) or the handler
 * throws, so no request leaves one behind.
 */
async function servedOnce(
  server: LifeServer,
  req: Request,
  clientId: string,
  extra: Record<string, string>
) {
  const close = () => server.mcp.close().catch(() => undefined);
  let res: Response;
  try {
    res = await createMcpHandler(() => server.mcp, {}).fetch(req, {
      authInfo: { clientId, extra, scopes: [], token: "" },
    });
  } catch (e) {
    await close();
    throw e;
  }
  if (!res.body) {
    await close();
    return res;
  }
  // A transformer's `cancel` (Streams spec, called by Bun) is not in TypeScript's lib yet.
  const closing: Transformer<Uint8Array, Uint8Array> & {
    cancel: () => unknown;
  } = { cancel: close, flush: close };
  const body = res.body.pipeThrough(new TransformStream(closing));
  return new Response(body, res);
}

/** Serves the agent tool server on loopback (`AGENT_TOOL_PORT`). */
export function startAgentToolServer(agentService: AgentService) {
  Bun.serve({
    development: false,
    fetch: agentToolRequestHandler(agentService),
    hostname: "127.0.0.1",
    maxRequestBodySize: 256 * 1024,
    port: AGENT_TOOL_PORT,
  });
}
