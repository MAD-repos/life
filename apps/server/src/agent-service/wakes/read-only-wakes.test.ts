import { describe, expect, test as it } from "bun:test";
import { openAssignment, register } from "../assignments/assignment-writes";
import type { setup as setupOf } from "../test-support/test-agent-service";
import { seeding, setup } from "../test-support/test-agent-service";
import { wakeDue } from "./wake-due";

// A turn of read-only power (`AgentPower` `reads`, work an unknown sender's words alone started) always starts a fresh
// session, and a full turn never resumes a session such work opened: a stranger's words never reach a session of full
// power, nor his full session's context a read-only one.

type Service = ReturnType<typeof setupOf>["agentService"];
type Opener = (id: string) => string;

/** When the worker's own listening waits until: past any wake of these tests. */
const LATER = "2999-01-01T00:00:00.000Z";

/** A made-up worker whose own listening waits, holding idle session `ref` first run by a turn on `opener`. */
const withSession = (
  { agentService, fake }: ReturnType<typeof setupOf>,
  opener: Opener,
  ref = "ses_made_up"
): string => {
  const id = register(agentService, { brief: "Test brief", runtime: "fake" });
  seeding(agentService.db).run(
    "update assignment set wait_until = ? where agent_id = ?",
    [LATER, id]
  );
  const first = opener(id);
  seeding(agentService.db).run(
    "insert into turn (agent_id, assignment_id, cause, started_at, begun_at, ended_at, session) values (?, ?, 'first turn', ?, ?, ?, ?)",
    [id, first, LATER, LATER, LATER, ref]
  );
  seeding(agentService.db).run(
    "update assignment set wait_until = ? where id = ?",
    [LATER, first]
  );
  seeding(agentService.db).run("update agent set session = ? where id = ?", [
    ref,
    id,
  ]);
  fake.sessions.set(ref, { running: false });
  return id;
};

/** Work an unknown sender's words alone started: Life opened it on a matter he knows no one in. */
const strangers =
  (agentService: Service): Opener =>
  (id: string): string =>
    openAssignment(agentService, id, {
      matter: "mat_unknown_sender",
      openedBy: "agent_service",
    });
/** Work he opened himself. */
const his =
  (agentService: Service): Opener =>
  (id: string): string =>
    openAssignment(agentService, id, { openedBy: "owner" });

describe("read-only power and sessions", () => {
  it("a read-only turn starts a fresh session, never the idle one its agent holds", async () => {
    const t = setup();
    const id = withSession(t, his(t.agentService));
    strangers(t.agentService)(id);
    await wakeDue(t.agentService);
    const [given] = t.fake.said;
    expect(given?.power).toBe("reads");
    expect(given?.ref).not.toBe("ses_made_up");
  });

  it("a full turn never resumes a session read-only work opened: it starts fresh", async () => {
    const t = setup();
    const id = withSession(t, strangers(t.agentService));
    his(t.agentService)(id);
    await wakeDue(t.agentService);
    const [given] = t.fake.said;
    expect(given?.power).toBe("full");
    expect(given?.ref).not.toBe("ses_made_up");
  });

  it("a full turn still resumes the idle session his own work opened", async () => {
    const t = setup();
    const id = withSession(t, his(t.agentService));
    his(t.agentService)(id);
    await wakeDue(t.agentService);
    const [given] = t.fake.said;
    expect(given?.power).toBe("full");
    expect(given?.ref).toBe("ses_made_up");
  });
});
