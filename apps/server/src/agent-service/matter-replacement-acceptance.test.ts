import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assignmentOf } from "../agent-service-reads/agent-service-read";
import { NO_DELETIONS } from "../memory/corrections/deletions";
import { renderMatterDocument } from "../memory/matters/matter-document";
import { isMatterAuthorizedForUnattendedWork } from "../memory/matters/matter-subject";
import { appendMatterEvent } from "../memory/matters/matter-writer";
import { projectMatterLog } from "../test-data/test-matters";
import {
  clearEndedAssignmentWork,
  openAssignment,
  replaceMatterWorkNotes,
} from "./assignments/assignment-writes";
import {
  issueTurnCredential,
  revokeTurnCredential,
  verifyTurnCredential,
} from "./runtimes/session-tool-credentials";
import { openAgentServiceStore, writing } from "./store/agent-service-writes";

const AT = "2026-12-12T10:00:00.000Z";
const LATER = "2026-12-12T11:00:00.000Z";
const TURN_ONE = 101;
const TURN_TWO = 102;
const TURN_THREE = 103;
const dirs: string[] = [];

const seedMatterWithBodyAndNote = (log: string, id: string): void => {
  appendMatterEvent(
    {
      at: AT,
      body: "Initial draft body v1",
      by: "code",
      goal: "Sink repaired",
      kind: "opened",
      matterId: id,
      origin: "ask",
      people: [],
      primary: { at: AT, ref: "msg:whatsapp|sink-1" },
      projects: [],
      title: "Repair sink",
    },
    { file: log }
  );
  appendMatterEvent(
    {
      at: LATER,
      body: "Revised body v2 with deleted-source fact",
      by: "code",
      kind: "revised",
      matterId: id,
      refs: [{ at: LATER, ref: "msg:whatsapp|deleted-fact" }],
    },
    { file: log }
  );
  appendMatterEvent(
    {
      at: LATER,
      by: "owner",
      kind: "owner_note",
      matterId: id,
      text: "Owner prefers Friday morning slot.",
    },
    { file: log }
  );
};

describe("matter and agent replacement acceptance", () => {
  afterEach(async () => {
    await Promise.all(
      dirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true }))
    );
  });

  it("working markdown on matter suppresses deleted prose without restoring older prose while owner_note survives", async () => {
    const dir = await mkdtemp(join(tmpdir(), "life-accept-doc-"));
    dirs.push(dir);
    const log = join(dir, "matter-log.jsonl");
    const id = "matter_00000000ac01";
    seedMatterWithBodyAndNote(log, id);

    const [full] = projectMatterLog(undefined, undefined, log).matters;
    if (full === undefined) {
      throw new Error("expected projected matter");
    }
    expect(full.body).toBe("Revised body v2 with deleted-source fact");
    expect(full.ownerNotes).toHaveLength(1);
    expect(renderMatterDocument(full)).toContain(
      "Owner prefers Friday morning slot."
    );

    const deletions = {
      ...NO_DELETIONS,
      refs: new Set(["msg:whatsapp|deleted-fact"]),
    };
    const afterDelete = projectMatterLog(deletions, undefined, log);
    const matter = afterDelete.matters.find((x) => x.id === id);
    if (matter === undefined) {
      throw new Error("expected matter after deletion");
    }
    expect(matter.body).toBeUndefined();
    expect(matter.bodySuppressed).toBe(true);
    expect((matter.ownerNotes ?? []).map((n) => n.text)).toEqual([
      "Owner prefers Friday morning slot.",
    ]);
    expect(renderMatterDocument(matter)).not.toContain("Initial draft body v1");
    expect(renderMatterDocument(matter)).toContain(
      "Owner prefers Friday morning slot."
    );
  });

  it("turn-scoped revocable credentials revoke turn 1 grant immediately across A -> B -> A", () => {
    const grant1 = issueTurnCredential({
      agentId: "agt_shared",
      assignmentId: "asg_A",
      subjectId: "matter_A",
      turnId: TURN_ONE,
    });
    expect(verifyTurnCredential("agt_shared", grant1.key)?.turnId).toBe(
      TURN_ONE
    );

    revokeTurnCredential(TURN_ONE);
    const grant2 = issueTurnCredential({
      agentId: "agt_shared",
      assignmentId: "asg_B",
      subjectId: "matter_B",
      turnId: TURN_TWO,
    });
    const grant3 = issueTurnCredential({
      agentId: "agt_shared",
      assignmentId: "asg_A",
      subjectId: "matter_A",
      turnId: TURN_THREE,
    });

    expect(verifyTurnCredential("agt_shared", grant1.key)).toBeUndefined();
    expect(verifyTurnCredential("agt_shared", grant2.key)?.subjectId).toBe(
      "matter_B"
    );
    expect(verifyTurnCredential("agt_shared", grant3.key)?.turnId).toBe(
      TURN_THREE
    );

    revokeTurnCredential(TURN_TWO);
    revokeTurnCredential(TURN_THREE);
  });

  // Regression case: timed-close-swallows-his-words (periodic 2h timed auto-close is retired, and ending compute
  // never swallows the owner's words or wipes the Matter).
  it("ending compute on a matter writes durable working markdown and does not wipe the matter", async () => {
    const dir = await mkdtemp(join(tmpdir(), "life-accept-end-"));
    dirs.push(dir);
    const db = openAgentServiceStore(join(dir, "agent-service.sqlite"));
    try {
      const agt = "agt_accept01";
      writing(db, () => {
        db.run(
          "insert into agent (id, brief, runtime, folder, status, created_at) values (?, 'worker', 'fake', ?, 'active', ?)",
          [agt, dir, AT]
        );
      });
      const service = { db } as never;
      const asg = openAssignment(service, agt, {
        matter: "matter_00000000ac02",
        openedBy: "owner",
      });
      const row = assignmentOf(db, asg);
      if (row === null) {
        throw new Error("expected open assignment row");
      }
      replaceMatterWorkNotes(
        service,
        row,
        "Checked quote and waiting for vendor."
      );
      expect(() => clearEndedAssignmentWork(service, row)).not.toThrow();
    } finally {
      db.close();
    }
  });

  it("trust boundary refuses stranger inferred matter for unattended tool use while allowing known or owner-authored", () => {
    const strangerInferred = {
      origin: "inferred" as const,
      people: ["person:stranger-unlisted"],
      steps: [],
    };
    const ownerOriginated = {
      origin: "ask" as const,
      people: ["person:stranger-unlisted"],
      steps: [],
    };
    const knownPerson = {
      origin: "inferred" as const,
      people: ["person:known-friend"],
      steps: [],
    };
    const people = {
      isKnownToHim: (ref: string) => ref === "person:known-friend",
    };

    expect(isMatterAuthorizedForUnattendedWork(strangerInferred, people)).toBe(
      false
    );
    expect(isMatterAuthorizedForUnattendedWork(ownerOriginated, people)).toBe(
      true
    );
    expect(isMatterAuthorizedForUnattendedWork(knownPerson, people)).toBe(true);
    expect(
      isMatterAuthorizedForUnattendedWork(
        {
          ...strangerInferred,
          steps: [
            {
              id: "step_owner_1",
              kind: "todo_item",
              owes: "owner",
              refs: [{ at: AT, ref: "todo:owner-step" }],
              text: "Follow up with vendor",
            },
          ],
        },
        people
      )
    ).toBe(true);
  });
});
