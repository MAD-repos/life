import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { SPENDING_MATTER_AT_UPGRADE_PREFIX } from "../../agent-service-reads/agent-service-schema";
import { storeVersionOf } from "../../agent-service-reads/agent-service-shape";
import { turnsEndedIn } from "../../agent-service-reads/agent-service-turn-reads";
import { spendOfTurn } from "../../memory/runs/spends";
import { V5_SCHEMA } from "./migration-source-schema";
import { preserveServiceHistory } from "./preserve-service-history";
import {
  HISTORICAL_STORE_STEPS,
  NAMING_STORE_VERSION,
  V6_DDL_SQL,
} from "./store-step";

const fixture = (): Database => {
  const db = new Database(":memory:");
  db.run(V5_SCHEMA);
  db.run(V6_DDL_SQL);
  db.run(`pragma user_version = ${NAMING_STORE_VERSION};
    insert into assignment(id, agent_id,opened_at,opened_by,notes_path,closed_at,wait_until,matter_id)
    values ('a','worker','01','owner','','09',null,'moved'), ('b','worker','02','owner','',null,'12',null), ('c','solo','02','owner','',null,'12',null);
    insert into request_owner values ('pinned','a');
    insert into session(agent_id,runtime,ref,link,started_at) values
      ('worker','first','known','','01'), ('worker','first','conflict','','01'), ('worker','other','conflict','','01');
    insert into cursor values ('${SPENDING_MATTER_AT_UPGRADE_PREFIX}a','original');
    insert into turn(id,agent_id,assignment_id,session,cause,started_at,ended_at,matter_id) values
      (1,'worker','a','known','tick','01','03',null),
      (2,'worker','a','conflict','compaction','04','05','direct'),
      (3,'worker','a','missing','tick','05','07',null),
      (4,'worker','b',null,'tick','02','03',null);
    insert into handed_work values (1,'a','project','02'),(2,'a','other','02'),(3,'b','project','02');
  `);
  return db;
};

describe("service-history-preservation", (): void => {
  it("keeps pins, explicit owners, lone assignments and unclaimed requests distinct", (): void => {
    using db = fixture();
    preserveServiceHistory(db, [
      { id: "pinned", agent: "worker", assignment: "b" },
      { id: "explicit", agent: "worker", assignment: "b" },
      { id: "legacy", agent: "solo" },
      { id: "pending", agent: "new" },
    ]);
    expect(
      db.query("select * from request_owner order by request_id").values()
    ).toStrictEqual([
      ["explicit", "b"],
      ["legacy", "c"],
      ["pinned", "a"],
    ]);
  });

  it("refuses a request assigned to a different agent", (): void => {
    using db = fixture();
    expect(() =>
      preserveServiceHistory(db, [
        { id: "wrong", agent: "solo", assignment: "b" },
      ])
    ).toThrow("Unresolved request assignment");
    expect(storeVersionOf(db)).toBe(NAMING_STORE_VERSION);
  });

  it("request-owner-at-ask: require agreement between original order and the sole open assignment", (): void => {
    using db = fixture();
    db.run(
      "update assignment set opened_at='2026-01-01', closed_at='2026-01-04' where id='a'; update assignment set opened_at='2026-01-03' where id='b'"
    );
    const request = { agent: "worker", id: "prior" };
    for (const at of ["2026-01-03", "2026-01-05", "2025-12-31"]) {
      expect(() => preserveServiceHistory(db, [{ ...request, at }])).toThrow(
        "Unresolved"
      );
    }
    preserveServiceHistory(db, [{ ...request, at: "2026-01-02" }]);
    expect(
      db
        .query(
          "select assignment_id from request_owner where request_id='prior'"
        )
        .values()
    ).toStrictEqual([["a"]]);
  });

  it("rejects ambiguous ownership atomically before any version change", (): void => {
    using db = fixture();
    expect(() =>
      preserveServiceHistory(db, [
        { id: "first", agent: "solo" },
        { id: "ambiguous", agent: "worker" },
      ])
    ).toThrow("Unresolved");
    expect(db.query("select * from request_owner").values()).toStrictEqual([
      ["pinned", "a"],
    ]);
    expect(storeVersionOf(db)).toBe(NAMING_STORE_VERSION);
  });
});
describe("service-history-preservation timing", (): void => {
  it("freezes caps independently of direct attribution, preserves unknown providers and handoff clocks", (): void => {
    using db = fixture();
    preserveServiceHistory(db, []);
    db.run("delete from cursor; update assignment set matter_id = 'later'");
    const before = db.serialize();
    preserveServiceHistory(db, []);
    expect(db.serialize()).toStrictEqual(before);
    expect(
      db
        .query(
          "select coalesce(runtime,'?'),coalesce(cap_matter_id,'?'),coalesce(matter_id,'?') from turn order by id"
        )
        .values()
    ).toStrictEqual([
      ["first", "original", "?"],
      ["?", "direct", "direct"],
      ["?", "original", "?"],
      ["?", "?", "?"],
    ]);
    expect(
      db
        .query(
          "select coalesce(ended_at,'?') from handed_work order by entry_id"
        )
        .values()
    ).toStrictEqual([["09"], ["07"], ["?"]]);
  });

  it("never stamps a historical input as converted", (): void => {
    using db = fixture();
    db.run(`pragma user_version = ${HISTORICAL_STORE_STEPS.length}`);
    expect(() => preserveServiceHistory(db, [])).toThrow(
      "requires a named store"
    );
  });
});

describe("service-history-preservation spending", (): void => {
  it("reports a missing or conflicting provider without inventing charges or losing actual cost", (): void => {
    using db = fixture();
    db.run(
      "update session set runtime = 'codex' where runtime = 'first'; update turn set cost_usd = 0.25 where id = 2"
    );
    preserveServiceHistory(db, []);
    const turns = turnsEndedIn(db, "00", "10");
    const costs = turns.map(spendOfTurn);
    expect(costs.map((row) => row.provider)).toStrictEqual([
      "codex",
      "unknown",
      "unknown",
      "unknown",
    ]);
    expect(costs.find((row) => row.basis === "meteredUsageCost")).toMatchObject(
      {
        provider: "unknown",
        usd: 0.25,
        hasCompleteCostData: true,
      }
    );
    expect(costs.at(-1)).toMatchObject({
      provider: "unknown",
      hasCompleteCostData: false,
    });
    db.run("delete from session");
    expect(turnsEndedIn(db, "00", "10").map(spendOfTurn)).toStrictEqual(costs);
  });
});

describe("service-history-preservation open work", (): void => {
  it("keeps open project work through a turn and closes it with its assignment", (): void => {
    using db = fixture();
    preserveServiceHistory(db, []);
    db.run(`insert into handed_work(entry_id,assignment_id,kind,handed_at) values (4,'b','ask','04');
      insert into turn(id,agent_id,assignment_id,cause,started_at) values(5,'worker','b','tick','05');
      update turn set ended_at = '06' where id = 5;`);
    const completed = db.query(
      "select kind,ended_at from handed_work where assignment_id='b' and ended_at is not null order by entry_id"
    );
    expect(completed.values()).toStrictEqual([["ask", "06"]]);
    db.run("update assignment set closed_at = '08' where id = 'b'");
    expect(completed.values()).toStrictEqual([
      ["project", "08"],
      ["ask", "06"],
    ]);
  });
});
