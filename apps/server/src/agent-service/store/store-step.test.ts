import { afterEach, describe, expect, it, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  columnsOf,
  hasTable,
  isOldShape,
  NOT_MIGRATED,
  STORE_VERSION,
  storeVersionOf,
} from "../../agent-service-reads/agent-service-shape";
import { openWritable } from "../../core/sqlite";
import { openAgentServiceStore } from "./agent-service-writes";
import type { StoreStep } from "./store-step";
import { applyStoreStep, runStoreSteps, STORE_STEPS } from "./store-step";

const COPY_OF_FIRST = /^agent-service-before-first-.*\.sqlite$/;
const COPY_OF_SECOND = /^agent-service-before-second-.*\.sqlite$/;
const WAIT_MS = 5000;
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
});

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "life-store-step-"));
  dirs.push(dir);
  const path = join(dir, "agent-service.sqlite");
  openAgentServiceStore(path).close();
  return { dir, path };
}

const stamp = (path: string, version: number): void => {
  const db = openWritable(path, WAIT_MS, { strict: true });
  db.run(`pragma user_version = ${version}`);
  db.close();
};

const freshAt = (version: number): { dir: string; path: string } => {
  const f = fresh();
  stamp(f.path, version);
  return f;
};

const isRefused = (path: string): boolean => {
  try {
    openAgentServiceStore(path).close();
    return false;
  } catch (error) {
    return String(error).includes(NOT_MIGRATED);
  }
};

const hasNote = (db: Parameters<StoreStep["isBefore"]>[0], note: string) =>
  db.query("select 1 from cursor where name = ?").get(note) !== null;

const step = (id: string, ran: string[], after?: string): StoreStep => ({
  change: (db) => {
    if (after && !hasNote(db, after)) {
      throw new Error(`${after} has not run`);
    }
    ran.push(id);
    db.run("insert into cursor (name, value) values (?, 'done')", [id]);
  },
  id,
  isBefore: (db) => !hasNote(db, id),
});

test("store steps run in order, each behind its own copy, and skip once done", () => {
  const { dir, path } = freshAt(STORE_VERSION);
  const ran: string[] = [];
  const steps = [step("first", ran), step("second", ran, "first")];
  runStoreSteps(path, dir, steps, STORE_VERSION);
  runStoreSteps(path, dir, steps, STORE_VERSION);
  expect(ran).toEqual(["first", "second"]);
  expect(
    readdirSync(dir)
      .filter((f) => f.startsWith("agent-service-before-"))
      .sort()
  ).toEqual([
    expect.stringMatching(COPY_OF_FIRST),
    expect.stringMatching(COPY_OF_SECOND),
  ]);
});

test("a store step that throws rolls back and throws its id, before any later step", () => {
  const { dir, path } = freshAt(STORE_VERSION);
  const ran: string[] = [];
  const failing: StoreStep = {
    change: (db) => {
      db.run("insert into cursor (name, value) values ('half', 'written')");
      throw new Error("made-up failure");
    },
    id: "failing",
    isBefore: () => true,
  };
  expect(() =>
    runStoreSteps(path, dir, [failing, step("later", ran)], STORE_VERSION)
  ).toThrow("store step failing: made-up failure");
  expect(ran).toEqual([]);
  const store = openWritable(path, WAIT_MS, { strict: true });
  expect(store.query("select name from cursor").all()).toEqual([]);
  expect(storeVersionOf(store)).toBe(STORE_VERSION);
  store.close();
});

test("runStoreSteps never auto-migrates an unconverted pre-epoch store", () => {
  const { dir, path } = freshAt(STORE_VERSION - 1);
  const ran: string[] = [];
  runStoreSteps(path, dir, [step("post-v8", ran)], STORE_VERSION);
  expect(ran).toEqual([]);
  expect(isRefused(path)).toBe(true);
});

describe("applyStoreStep", () => {
  it("shares transaction and stamp without backups", () => {
    const { dir, path } = freshAt(STORE_VERSION);
    const ran: string[] = [];
    const nextStep = step("shared-next", ran);
    const db = openWritable(path, undefined, { strict: true });
    try {
      applyStoreStep(db, nextStep, STORE_VERSION + 1, { isRequired: true });
      expect(storeVersionOf(db)).toBe(STORE_VERSION + 1);
      expect(() =>
        applyStoreStep(db, nextStep, STORE_VERSION + 1, { isRequired: true })
      ).toThrow("store step shared-next: unexpected store state");
    } finally {
      db.close();
    }
    expect(ran).toStrictEqual(["shared-next"]);
    expect(
      readdirSync(dir).filter((f) => f.startsWith("agent-service-before-"))
    ).toStrictEqual([]);
  });
});

describe("the old shape", () => {
  it("a column gone is old; an unknown table SCHEMA lacks is ignored; a table of SCHEMA gone is old to openAgentServiceStore only", () => {
    const { path } = fresh();
    const db = openWritable(path, WAIT_MS, { strict: true });
    db.run("create table unrelated_extra (x text)");
    const withExtra = isOldShape(db);
    db.run("drop table move");
    const shapes = [withExtra, isOldShape(db), isOldShape(db, true)];
    db.run("alter table quiet_line drop column eta");
    shapes.push(isOldShape(db));
    db.close();
    expect(shapes).toStrictEqual([false, false, true, true]);
  });

  it("runStoreSteps upgrades a v8 store holding retired T3/life-work tables to exact current schema parity", () => {
    const { dir, path } = freshAt(STORE_VERSION - STORE_STEPS.length);
    const db = openWritable(path, WAIT_MS, { strict: true });
    db.run(
      "create table t3_thread (assignment_id text primary key, thread_id text not null, link text not null, sent_at text not null, sent_turn integer, taken_at text, seen text not null default '')"
    );
    db.run(
      "create table life_work_handoff (key text primary key, thread text not null, handed_at text not null, error text)"
    );
    db.run(
      "create table life_work_follow (id text primary key, what text not null, entry integer not null, asked_at text not null, told_at text)"
    );
    db.run(
      "create index life_work_follow_untold on life_work_follow (id) where told_at is null"
    );
    db.close();
    expect(isRefused(path)).toBe(true);

    runStoreSteps(path, dir, STORE_STEPS);

    expect(isRefused(path)).toBe(false);
    const upgraded = openWritable(path, WAIT_MS, { strict: true });
    const clean = openAgentServiceStore(join(dir, "clean.sqlite"));
    try {
      expect(storeVersionOf(upgraded)).toBe(STORE_VERSION);
      expect(hasTable(upgraded, "t3_thread")).toBe(false);
      expect(hasTable(upgraded, "life_work_handoff")).toBe(false);
      expect(hasTable(upgraded, "life_work_follow")).toBe(false);
      expect(columnsOf(upgraded)).toEqual(columnsOf(clean));
    } finally {
      upgraded.close();
      clean.close();
    }
  });

  it("thread-entry-acts gives a v10 store's thread entries an empty acts list, keeping their rows, at schema parity", () => {
    const { dir, path } = freshAt(10);
    const db = openWritable(path, WAIT_MS, { strict: true });
    db.run(
      "insert into thread_entry (asked_at, words, answer) values ('2026-12-17T11:11:53Z', 'made-up words', 'made-up answer')"
    );
    db.run("alter table thread_entry drop column acts");
    db.close();
    expect(isRefused(path)).toBe(true);

    runStoreSteps(path, dir, STORE_STEPS);

    const upgraded = openWritable(path, WAIT_MS, { strict: true });
    const clean = openAgentServiceStore(join(dir, "clean.sqlite"));
    try {
      expect(storeVersionOf(upgraded)).toBe(STORE_VERSION);
      expect(
        upgraded.query("select words, answer, acts from thread_entry").all()
      ).toEqual([
        { acts: "[]", answer: "made-up answer", words: "made-up words" },
      ]);
      expect(columnsOf(upgraded)).toEqual(columnsOf(clean));
    } finally {
      upgraded.close();
      clean.close();
    }
  });

  it("native-session adds the runtimes' own session ids, keeping every turn", () => {
    const { dir, path } = freshAt(STORE_VERSION - 1);
    const db = openWritable(path, WAIT_MS, { strict: true });
    db.run("drop table native_session");
    db.run(
      "insert into turn (id, agent_id, assignment_id, cause, started_at, session) values (1, 'agt_a', 'asg_a', 'tick', '2026-12-01T00:00:00Z', 't3-thread-1')"
    );
    db.close();
    expect(isRefused(path)).toBe(true);

    runStoreSteps(path, dir, STORE_STEPS);

    const upgraded = openWritable(path, WAIT_MS, { strict: true });
    const clean = openAgentServiceStore(join(dir, "clean.sqlite"));
    try {
      expect(storeVersionOf(upgraded)).toBe(STORE_VERSION);
      expect(upgraded.query("select session from turn").all()).toEqual([
        { session: "t3-thread-1" },
      ]);
      expect(columnsOf(upgraded)).toEqual(columnsOf(clean));
    } finally {
      upgraded.close();
      clean.close();
    }
  });

  it("drop-retired-runtimes drops the Claude and pi runtime blocks and turn.search_usd, keeping every turn, the open one untouched", () => {
    const { dir, path } = freshAt(STORE_VERSION - 2);
    const db = openWritable(path, WAIT_MS, { strict: true });
    db.run("alter table turn add column search_usd real");
    db.run(
      "insert into runtime_block (runtime, why, checked_at) values ('claude', 'gone', '2026-12-01T00:00:00Z'), ('pi', null, '2026-12-01T00:00:00Z'), ('codex', 'signed out', '2026-12-01T00:00:00Z')"
    );
    db.run(
      "insert into turn (id, agent_id, assignment_id, cause, started_at, ended_at, cost_usd, search_usd) values (1, 'agt_a', 'asg_a', 'tick', '2026-12-01T00:00:00Z', '2026-12-01T00:01:00Z', 0.5, 0.25), (2, 'agt_a', 'asg_a', 'tick', '2026-12-01T00:02:00Z', null, null, null)"
    );
    db.close();
    expect(isRefused(path)).toBe(true);

    runStoreSteps(path, dir, STORE_STEPS);

    const upgraded = openWritable(path, WAIT_MS, { strict: true });
    const clean = openAgentServiceStore(join(dir, "clean.sqlite"));
    try {
      expect(storeVersionOf(upgraded)).toBe(STORE_VERSION);
      expect(
        upgraded.query("select runtime, why from runtime_block").all()
      ).toEqual([{ runtime: "codex", why: "signed out" }]);
      expect(
        upgraded
          .query("select id, ended_at, cost_usd from turn order by id")
          .all()
      ).toEqual([
        { cost_usd: 0.5, ended_at: "2026-12-01T00:01:00Z", id: 1 },
        { cost_usd: null, ended_at: null, id: 2 },
      ]);
      expect(columnsOf(upgraded)).toEqual(columnsOf(clean));
      expect(
        readdirSync(dir).some((f) =>
          f.startsWith("agent-service-before-drop-retired-runtimes-")
        )
      ).toBe(true);
    } finally {
      upgraded.close();
      clean.close();
    }
  });

  it("openAgentServiceStore refuses a store below STORE_VERSION, and opens it once stamped", () => {
    const { path } = fresh();
    stamp(path, STORE_VERSION - 1);
    const below = isRefused(path);
    stamp(path, STORE_VERSION);
    expect([below, isRefused(path)]).toStrictEqual([true, false]);
  });

  // Regression case complaint-record-old-kind: retiring caretaker deletes the complaints cursor and never reads legacy complaint rows on tick.
  it("retire-caretaker upgrades a v8 store, ends active caretaker rows and clears its state", () => {
    const { dir, path } = freshAt(8);
    const seed = openWritable(path, WAIT_MS, { strict: true });
    seed.run(
      "insert into agent (id, brief, runtime, folder, status, role, created_at) values ('agt_care', 'b', 'pi', '/tmp', 'active', 'caretaker', '2026-12-01T00:00:00Z'), ('agt_main', 'b', 'pi', '/tmp', 'active', 'main', '2026-12-01T00:00:00Z')"
    );
    seed.run(
      "insert into assignment (id, agent_id, opened_at, opened_by, wait_until) values ('asg_care', 'agt_care', '2026-12-01T00:00:00Z', 'owner', '2026-12-02T00:00:00Z')"
    );
    seed.run(
      "insert into role_runtime_seen (role, runtime, seen_at) values ('caretaker', 'pi', '2026-12-01T00:00:00Z'), ('main', 'pi', '2026-12-01T00:00:00Z')"
    );
    seed.run(
      "insert into cursor (name, value) values ('complaints', '42'), ('spoken-asks', '{\"line\":1,\"waiting\":[]}')"
    );
    seed.close();

    runStoreSteps(path, dir);

    const db = openAgentServiceStore(path);
    try {
      expect(storeVersionOf(db)).toBe(STORE_VERSION);
      expect(
        db
          .query<{ id: string; status: string }, []>(
            "select id, status from agent order by id"
          )
          .all()
      ).toEqual([
        { id: "agt_care", status: "ended" },
        { id: "agt_main", status: "active" },
      ]);
      expect(
        db
          .query<{ closed_at: string | null }, []>(
            "select closed_at from assignment where id = 'asg_care'"
          )
          .get()?.closed_at
      ).toBeTruthy();
      expect(
        db
          .query<{ role: string }, []>(
            "select role from role_runtime_seen order by role"
          )
          .all()
      ).toEqual([{ role: "main" }]);
      expect(
        db.query<{ name: string }, []>("select name from cursor").all()
      ).toEqual([{ name: "spoken-asks" }]);
    } finally {
      db.close();
    }
  });
});
