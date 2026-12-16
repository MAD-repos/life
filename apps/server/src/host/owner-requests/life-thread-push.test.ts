import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test as it, spyOn } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { SCHEMA } from "../../agent-service-reads/agent-service-schema";
import { DAY } from "../../core/clock";
import { AGENT_SERVICE_STORE } from "../../core/paths";
import { pushIdOf } from "../../core/push-id";
import { setSettings } from "../../core/settings";
import { OWNER_REQUESTS } from "../../memory/owner-requests/submitted-request-events";
import { readLifeConversation } from "./life-thread";

const spies: ReturnType<typeof spyOn>[] = [];
let db: Database;

beforeEach(async () => {
  rmSync(OWNER_REQUESTS, { force: true });
  setSettings({
    agentService: { defaultRuntime: "claude", runtimes: { claude: {} } },
  });
  rmSync(dirname(AGENT_SERVICE_STORE), { force: true, recursive: true });
  mkdirSync(dirname(AGENT_SERVICE_STORE), { recursive: true });
  db = new Database(AGENT_SERVICE_STORE, { create: true, strict: true });
  db.run(SCHEMA);
  db.run(
    "insert into assignment (id, agent_id, opened_at, opened_by, wait_until) values ('asg_a', 'agt_a', '', 'owner', '')"
  );
  db.run(
    "insert into agent (id, status, created_at, brief, runtime, folder) values ('agt_a', 'active', '', '', 'claude', '')"
  );
  const who = await import("../../memory/people/read-people");
  const people = await who.readPeople();
  const mattersMod = await import("../../memory/matters/matters");
  spies.push(
    spyOn(await import("./inbox"), "readOpenRequests").mockResolvedValue([]),
    spyOn(who, "readPeople").mockResolvedValue(people),
    spyOn(mattersMod, "matterBookStampOf").mockReturnValue(
      `stamp-${Date.now()}`
    ),
    spyOn(mattersMod, "readMatterBook").mockResolvedValue([
      {
        id: "mat_flight",
        status: "waiting_on_someone",
      } as never,
    ])
  );
});

afterEach(() => {
  for (const s of spies.splice(0)) {
    s.mockRestore();
  }
  db.close();
});

it("read_life_conversation with pushId returns the exact exchange (heard with grounded progress, or older answer with late reply and matter status)", async () => {
  const oldTime = new Date(Date.now() - 10 * DAY).toISOString();
  const nowIso = new Date().toISOString();
  const heardRow = db
    .query<{ id: number }, [string]>(
      "insert into thread_entry (asked_at, words) values (?, 'What time is my flight?') returning id"
    )
    .get(nowIso);
  if (!heardRow) {
    throw new Error("missing heard row");
  }
  db.run("insert into cursor (name, value) values (?, ?)", [
    `thread_progress:${heardRow.id}`,
    JSON.stringify({
      at: nowIso,
      verb: "Checked",
      what: "flight updates",
    }),
  ]);

  const heardPage = (await readLifeConversation({
    pushId: pushIdOf(`thread:heard:${heardRow.id}`),
  })) as {
    matchedEntryId?: number | null;
    items: {
      id?: number;
      words?: string;
      progress?: { at: string; verb: string; what: string };
    }[];
  };
  expect(heardPage.matchedEntryId).toBe(heardRow.id);
  expect(heardPage.items).toHaveLength(1);
  expect(heardPage.items[0]?.id).toBe(heardRow.id);
  expect(heardPage.items[0]?.words).toBe("What time is my flight?");
  expect(heardPage.items[0]?.progress).toMatchObject({
    verb: "Checked",
    what: "flight updates",
  });

  // An exchange older than 3 days still resolves by pushId, along with its late reply and Matter status.
  db.run("update assignment set matter_id = 'mat_flight' where id = 'asg_a'");
  const oldRow = db
    .query<{ id: number }, [string]>(
      "insert into thread_entry (asked_at, words, answer, answered_at) values (?1, 'Check hotel checkout', 'Checkout moved to 13:00.', ?1) returning id"
    )
    .get(oldTime);
  if (!oldRow) {
    throw new Error("missing old row");
  }
  db.run(
    "insert into handed_work (entry_id, assignment_id, kind, handed_at) values (?1, 'asg_a', 'research', ?2)",
    [oldRow.id, oldTime]
  );
  db.run(
    "insert into thread_entry (asked_at, answer, answered_at, follows) values (?1, 'Confirmed late checkout with reception.', ?1, ?2)",
    [oldTime, oldRow.id]
  );

  const answerPage = (await readLifeConversation({
    pushId: pushIdOf(`thread:answer:${oldRow.id}`),
  })) as {
    matchedEntryId?: number | null;
    items: {
      id?: number;
      answer?: string;
      follows?: number | null;
      handed?: { matter: string | null; matterStatus?: string }[];
    }[];
  };
  expect(answerPage.matchedEntryId).toBe(oldRow.id);
  expect(answerPage.items.map((i) => i.answer)).toEqual([
    "Checkout moved to 13:00.",
    "Confirmed late checkout with reception.",
  ]);
  expect(answerPage.items[0]?.handed?.[0]?.matter).toBe("mat_flight");
  expect(answerPage.items[0]?.handed?.[0]?.matterStatus).toBe(
    "waiting_on_someone"
  );

  const missing = (await readLifeConversation({
    pushId: "0000000000000000",
  })) as { matchedEntryId?: number | null; items: unknown[] };
  expect(missing.matchedEntryId).toBeNull();
  expect(missing.items).toEqual([]);
});
