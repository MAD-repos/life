import { describe, expect, it } from "bun:test";
import { openAssignment, register } from "../assignments/assignment-writes";
import type { AgentPower } from "../runtimes/contract";
import {
  agentToolConnectionOf,
  issueTurnCredential,
} from "../runtimes/session-tool-credentials";
import type { AgentService } from "../store/agent-service-writes";
import { seeding, setup } from "../test-support/test-agent-service";
import { agentToolRequestHandler } from "./agent-tool-server";

// A turn of read-only power (`AgentPower` `reads`) gets the reader's tools at its agent tool server, whatever its runtime
// let through: a card and its own assignment's lifecycle, beside the connector's reads (`agent-tool-server.test.ts`). Nothing
// else of Life's.

/** The reader's whole agent tool server. */
const READER_TOOLS = [
  "finish_assignment",
  "read_agent_turn_context",
  "replace_matter_work_notes",
  "set_assignment_wake_conditions",
  "submit_request_for_owner",
];

interface TurnKey {
  id: string;
  key: string;
}

interface ToolsAnswer {
  error?: { message: string };
  result?: {
    content?: { text: string }[];
    isError?: boolean;
    tools?: { name: string }[];
  };
}

const DATA_PREFIX = "data:";

/** A made-up worker on a matter an unknown sender opened, with a turn of `power` and its key. */
const turnOf = (agentService: AgentService, power: AgentPower): TurnKey => {
  const id = register(agentService, {
    brief: "Test brief: a made-up bakery's order",
    runtime: "fake",
  });
  const assignment = openAssignment(agentService, id, {
    matter: "mat_unknown_sender",
    openedBy: "agent_service",
  });
  const turnId = Number(
    seeding(agentService.db).run(
      "insert into turn (agent_id, assignment_id, cause, started_at) values (?, ?, 'first turn', '2026-11-18T09:00:00.000Z')",
      [id, assignment]
    ).lastInsertRowid
  );
  const { key } = issueTurnCredential(agentService.db, {
    agentId: id,
    assignmentId: assignment,
    power,
    subjectId: "mat_unknown_sender",
    turnId,
  });
  return { id, key };
};

/** Agent `id`'s answer to one JSON-RPC call at `path` with `key`. */
const rpc = async (
  agentService: AgentService,
  id: string,
  key: string,
  body: { method: string; params?: object }
): Promise<ToolsAnswer> => {
  const res = await agentToolRequestHandler(agentService)(
    new Request(`http://127.0.0.1/mcp/${id}`, {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", ...body }),
      headers: {
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      method: "POST",
    })
  );
  const text = await res.text();
  const data = text.split("\n").find((l) => l.startsWith(DATA_PREFIX));
  const answer: ToolsAnswer = JSON.parse(
    data ? data.slice(DATA_PREFIX.length) : "{}"
  );
  return answer;
};

const namesOf = async (
  agentService: AgentService,
  id: string,
  key: string
): Promise<string[]> =>
  (
    (await rpc(agentService, id, key, { method: "tools/list" })).result
      ?.tools ?? []
  ).map((t) => t.name);

describe("the reader role", () => {
  it("lists only a card and its own assignment's lifecycle; a full turn of the same work lists a worker's", async () => {
    const { agentService } = setup();
    const reader = turnOf(agentService, "reads");
    expect(
      (await namesOf(agentService, reader.id, reader.key)).toSorted((a, b) =>
        a.localeCompare(b)
      )
    ).toStrictEqual(READER_TOOLS);
    const worker = turnOf(agentService, "full");
    const workerTools = await namesOf(agentService, worker.id, worker.key);
    expect(workerTools).toContain("create_matter");
    expect(workerTools).toContain("answer_assignment_question");
    expect(workerTools.length).toBeGreaterThan(READER_TOOLS.length);
  });

  it("refuses a worker's tool it does not list, even called by name", async () => {
    const { agentService } = setup();
    const reader = turnOf(agentService, "reads");
    const called = await rpc(agentService, reader.id, reader.key, {
      method: "tools/call",
      params: {
        arguments: { ask: "evt_made_up", name: "A made-up matter" },
        name: "create_matter",
      },
    });
    const said = called.error?.message ?? called.result?.content?.[0]?.text;
    expect(called.error !== undefined || called.result?.isError === true).toBe(
      true
    );
    expect(said).toContain("create_matter");
  });

  it("is never a session he opens himself: his manual key keeps a worker's tools", async () => {
    const { agentService } = setup();
    const reader = turnOf(agentService, "reads");
    const manual = agentToolConnectionOf(reader.id).key;
    expect(await namesOf(agentService, reader.id, manual)).toContain(
      "create_matter"
    );
  });
});
