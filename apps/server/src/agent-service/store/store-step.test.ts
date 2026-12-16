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

  it("runStoreSteps upgrades a v8 store holding retired T3/life-work tables to exact v9 schema parity", () => {
    const { dir, path } = freshAt(STORE_VERSION - 1);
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

  it("openAgentServiceStore refuses a store below STORE_VERSION, and opens it once stamped", () => {
    const { path } = fresh();
    stamp(path, STORE_VERSION - 1);
    const below = isRefused(path);
    stamp(path, STORE_VERSION);
    expect([below, isRefused(path)]).toStrictEqual([true, false]);
  });
});
