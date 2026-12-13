import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { turnsEndedIn } from "../../agent-service-reads/agent-service-turn-reads";
import { V5_SCHEMA } from "./migration-source-schema";
import { preserveServiceHistory } from "./preserve-service-history";
import { NAMING_STORE_VERSION, V6_DDL_SQL } from "./store-step";

test("a turn's runtime: its model's, else (before turn.model) its session's, each turn once", () => {
  using db = new Database(":memory:");
  db.exec(
    `${V5_SCHEMA};${V6_DDL_SQL};pragma user_version = ${NAMING_STORE_VERSION}`
  );
  const session = db.query(
    "insert into session (agent_id, runtime, ref, link, started_at) values ('a', ?, ?, '', '2020-01-01')"
  );
  session.run("codex", "s1");
  session.run("codex", "s1");
  session.run("claude", "s2");
  const turn = db.query(
    "insert into turn (agent_id, assignment_id, session, cause, started_at, ended_at, model) values ('a', 'x', ?, 'event', '2020-01-01', ?, ?)"
  );
  turn.run("s1", "2020-01-02T01:00:00.000Z", null);
  turn.run("s2", "2020-01-02T02:00:00.000Z", "codex:gpt");
  turn.run("s2", "2020-01-02T03:00:00.000Z", null);
  turn.run("s2", "2020-01-03T00:00:00.000Z", null);
  preserveServiceHistory(db, []);
  expect(
    turnsEndedIn(
      db,
      "2020-01-02T00:00:00.000Z",
      "2020-01-03T00:00:00.000Z"
    ).map((t) => [t.model, t.runtime])
  ).toEqual([
    [null, "codex"],
    ["codex:gpt", null],
    [null, "claude"],
  ]);
});
