import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  chmod,
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  NOT_MIGRATED,
  STORE_VERSION,
  storeVersionOf,
} from "../../agent-service-reads/agent-service-shape";
import type {
  MigrationReport,
  MigrationRoots,
} from "../../core/final-migration-contract";
import { openAgentServiceStore } from "./agent-service-writes";
import { V5_SCHEMA } from "./migration-source-schema";
import {
  inspectNamingStore,
  stageNamingStore,
  verifyNamingStore,
} from "./naming-store-step";
import { NAMING_STORE_VERSION, STORE_STEPS } from "./store-step";

const AT = "2026-12-10T10:00:00.000Z";
const LATER = "2026-12-10T11:00:00.000Z";
const V4 = 4;
const V5 = 5;
const V6 = 6;
const V7 = 7;
const ZERO = 0;
const ONE = 1;
const TWO = 2;
const THREE = 3;
const READ_ONLY_MODE = 0o444;
const WRITABLE_MODE = 0o644;

interface RootsPair {
  readonly finalState: string;
  readonly srcState: string;
}

interface Fixture {
  readonly base: string;
  readonly finalState: string;
  readonly source: MigrationRoots;
  readonly sourceDbPath: string;
  readonly stagedDbPath: string;
  readonly staging: MigrationRoots;
}

type SetupFn = (db: Database, roots: RootsPair) => void;

const buildRoots = (base: string): Fixture => {
  const srcState = join(base, "source", "state");
  const stgState = join(base, "staging", "state");
  const finalState = join(base, "nonexistent-final", "state");
  return {
    base,
    finalState,
    source: {
      finalState,
      machine: join(base, "source", "machine"),
      ownerData: join(base, "source", "owner"),
      state: srcState,
    },
    sourceDbPath: join(srcState, "desk", "desk.sqlite"),
    stagedDbPath: join(stgState, "agent-service", "agent-service.sqlite"),
    staging: {
      finalState,
      machine: join(base, "staging", "machine"),
      ownerData: join(base, "staging", "owner"),
      state: stgState,
    },
  };
};

const makeFixture = async (setup?: SetupFn): Promise<Fixture> => {
  const f = buildRoots(await mkdtemp(join(tmpdir(), "life-n2-store-")));
  await Promise.all([
    mkdir(join(f.source.state, "desk"), { recursive: true }),
    mkdir(join(f.staging.state, "agent-service"), { recursive: true }),
  ]);
  if (setup) {
    const db = new Database(f.sourceDbPath, { strict: true });
    db.run(V5_SCHEMA);
    db.run("pragma user_version = 5");
    setup(db, { finalState: f.finalState, srcState: f.source.state });
    db.close();
    await copyFile(f.sourceDbPath, f.stagedDbPath);
  }
  return f;
};

const withFixture = async (
  setup: SetupFn | undefined,
  run: (f: Fixture) => Promise<void>
): Promise<void> => {
  const f = await makeFixture(setup);
  try {
    await run(f);
  } finally {
    await chmod(f.sourceDbPath, WRITABLE_MODE).catch(
      (): undefined => undefined
    );
    await rm(f.base, { force: true, recursive: true });
  }
};

const SEED_STATIC_SQL = [
  `insert into turn (id, agent_id, assignment_id, session, cause, started_at, begun_at, ended_at, outcome, tokens_in, tokens_out, tokens_cached, cost_usd, search_usd, matter_id) values (1, 'agt_claude', 'asg_desk', 'claude-live-1', 'event', '${AT}', '${AT}', '${LATER}', 'waited', 100, 50, 25, 1.25, 0.5, 'matter_1'), (2, 'agt_codex', 'asg_owner', 'codex-live-1', 'event', '${AT}', '${AT}', '${LATER}', 'waited', 200, 40, 10, 0.75, 0.0, 'matter_2')`,
  `insert into turn_input (turn_id, source, ref, handed_at, applied_at) values (1, 'event', 'evt_1@t', '${AT}', '${AT}')`,
  `insert into event (assignment_id, event_id, name, payload, received_at) values ('asg_desk', 'evt_pending', 'message.received', '{}', '${AT}')`,
  `insert into anchor (assignment_id, step, added_at) values ('asg_ins', 'ins_000000001', '${AT}')`,
  "insert into cursor (name, value) values ('spending-matter-at-upgrade:asg_desk', 'matter_1')",
  "insert into decision_owner (decision_id, assignment_id) values ('dec_1', 'asg_desk'), ('dec_2', 'asg_owner')",
  `insert into spending_stop_decision (decision_id, assignment_id, turn_id, approve_option, asked_at) values ('dec_stop_1', 'asg_desk', 1, 'keep_going', '${AT}')`,
  `insert into matter_work (matter_id, agent_id, session, lease, last_result, last_turn_at) values ('matter_1', 'agt_claude', 'claude-live-1', 'idle', 'waited', '${LATER}'), ('matter_2', 'agt_codex', 'codex-live-1', 'idle', 'waited', '${LATER}')`,
  `insert into move (ask, agent_id, assignment_id, to_runtime, asked_at, failed_at, failed) values ('ask_m1', 'agt_claude', 'asg_desk', 'codex', '${AT}', '${LATER}', 'desk_full')`,
  `insert into thread_entry (id, asked_at, words) values (10, '${AT}', 'hi')`,
  `insert into handed_work (entry_id, assignment_id, kind, handed_at) values (10, 'asg_desk', 'ask', '${AT}')`,
  `insert into runtime_fallback (agent_id, from_runtime, at) values ('agt_codex', 'claude', '${AT}')`,
].join(";\n");

const seedRichV5 = (db: Database, roots: RootsPair): void => {
  db.run(
    `insert into agent (id, brief, runtime, folder, session, link, status, role, created_at) values
      (?1, 'claude worker', 'claude', ?2, 'claude-live-1', 'claude://resume?session=claude-live-1', 'active', null, ?7),
      (?3, 'claude stopped', 'claude', ?4, 'claude-stop-1', 'claude://resume?session=claude-stop-1', 'stopped', null, ?7),
      ('agt_claude_ended', 'claude old', 'claude', '/', 'claude-old-1', 'claude://resume?session=claude-old-1', 'ended', null, ?7),
      ('agt_codex', 'codex worker', 'codex', '/external/repos/app', 'codex-live-1', 'codex://1', 'active', null, ?7),
      ('agt_sibling', 'sibling dir', 'pi', ?5, 'pi-live-1', 'pi://1', 'active', null, ?7),
      ('agt_main', 'main', 'claude', ?6, 'claude-main-1', 'claude://resume?session=claude-main-1', 'active', 'main', ?7)`,
    [
      "agt_claude",
      join(roots.finalState, "desk", "agents", "agt_claude"),
      "agt_claude_stop",
      join(roots.srcState, "desk", "worktrees", "agt_claude_stop"),
      join(roots.finalState, "desk-backup", "agents", "agt_sibling"),
      join(roots.finalState, "desk"),
      AT,
    ]
  );
  db.run(
    "insert into assignment (id, agent_id, opened_at, opened_by, wait_until, notes_path, closed_at, matter_id) values ('asg_desk', 'agt_claude', ?1, 'desk', ?2, ?3, null, 'matter_1'), ('asg_owner', 'agt_codex', ?1, 'owner', ?2, '/external/notes/asg_owner.md', null, 'matter_2'), ('asg_rel', 'agt_claude_stop', ?1, 'desk', ?2, 'assignments/asg_rel.md', ?2, null), ('asg_ins', 'agt_sibling', ?1, 'desk', ?2, '', null, null)",
    [
      AT,
      LATER,
      join(roots.finalState, "desk", "agents", "assignments", "asg_desk.md"),
    ]
  );
  db.run(
    "insert into session (agent_id, runtime, ref, link, started_at, ended_at, why_ended) values ('agt_claude', 'claude', 'claude-live-1', 'claude://1', ?1, null, null), ('agt_claude', 'claude', 'claude-park-rt', 'claude://rt', ?1, ?2, 'runtime'), ('agt_claude', 'claude', 'claude-park-fb', 'claude://fb', ?1, ?2, 'fallback'), ('agt_claude_stop', 'claude', 'claude-stop-1', 'claude://stop', ?1, null, null), ('agt_codex', 'codex', 'codex-live-1', 'codex://1', ?1, null, null), ('agt_main', 'claude', 'claude-main-1', 'claude://main', ?1, null, null)",
    [AT, LATER]
  );
  db.run(SEED_STATIC_SQL);
};

const seedPreAnchorOpenTurn = (db: Database, version: number): void => {
  db.run(`pragma user_version = ${version}`);
  db.run(
    "insert into agent (id, brief, runtime, folder, status, created_at) values ('agt_1', 'b', 'claude', '/', 'active', ?1)",
    [AT]
  );
  db.run(
    "insert into assignment (id, agent_id, opened_at, opened_by, wait_until, notes_path) values ('asg_open', 'agt_1', ?1, 'desk', ?2, '')",
    [AT, LATER]
  );
  db.run(
    "insert into anchor (assignment_id, step, added_at) values ('asg_open', 'obs_00000000d299', ?1)",
    [AT]
  );
  db.run(
    "insert into turn (id, agent_id, assignment_id, cause, started_at, begun_at, ended_at, outcome) values (1, 'agt_1', 'asg_open', 'event', ?1, ?1, null, null)",
    [AT]
  );
};

const EXPECTED_RICH_COUNTS: Readonly<Record<string, number>> = {
  "N2.agentFolders": THREE,
  "N2.assignmentNotesPaths": ONE,
  "N2.assignmentsOpenedBy": THREE,
  "N2.claudeAgentsCleared": THREE,
  "N2.claudeMatterWorkCleared": ONE,
  "N2.claudeParkedSessionsCleared": TWO,
  "N2.claudeSessionsClosed": THREE,
  "N2.moveDeskFull": ONE,
  "N2.requestEventCursors": ZERO,
  "N2.requestEvents": ZERO,
  "N2.requestOwners": TWO,
  "N2.spendingStopRequests": ONE,
  "N2.stores": ONE,
};

const blockerCodesOf = (report: MigrationReport): string[] =>
  report.blockers.map((b: { readonly code: string }): string => b.code);

const queryValues = (path: string, sql: string): unknown[][] => {
  const db = new Database(path, { readonly: true, strict: true });
  try {
    return db.query<unknown[], []>(sql).values();
  } finally {
    db.close();
  }
};

const runSqlOnPath = (path: string, fn: (db: Database) => void): void => {
  const db = new Database(path, { strict: true });
  try {
    fn(db);
  } finally {
    db.close();
  }
};

const readVersion = (path: string): number => {
  const db = new Database(path, { readonly: true, strict: true });
  try {
    return storeVersionOf(db);
  } finally {
    db.close();
  }
};

const expectedAgentsAfter = (finalState: string): unknown[][] => [
  [
    "agt_claude",
    join(finalState, "agent-service", "agents", "agt_claude"),
    "NONE",
    "NONE",
  ],
  [
    "agt_claude_ended",
    "/",
    "claude-old-1",
    "claude://resume?session=claude-old-1",
  ],
  [
    "agt_claude_stop",
    join(finalState, "agent-service", "worktrees", "agt_claude_stop"),
    "NONE",
    "NONE",
  ],
  ["agt_codex", "/external/repos/app", "codex-live-1", "codex://1"],
  ["agt_main", join(finalState, "agent-service"), "NONE", "NONE"],
  [
    "agt_sibling",
    join(finalState, "desk-backup", "agents", "agt_sibling"),
    "pi-live-1",
    "pi://1",
  ],
];

const expectedAssignmentsAfter = (finalState: string): unknown[][] => [
  [
    "asg_desk",
    "agent_service",
    join(finalState, "agent-service", "agents", "assignments", "asg_desk.md"),
  ],
  ["asg_ins", "agent_service", ""],
  ["asg_owner", "owner", "/external/notes/asg_owner.md"],
  ["asg_rel", "agent_service", "assignments/asg_rel.md"],
];

describe("naming-store-step N2 fresh and idempotent staging", () => {
  it("handles fresh installs cleanly without creating files", async () => {
    await withFixture(undefined, async (f: Fixture): Promise<void> => {
      const results = await Promise.all([
        inspectNamingStore(f.source),
        stageNamingStore(f.source, f.staging),
        verifyNamingStore(f.staging),
      ]);
      expect(results).toStrictEqual([
        { blockers: [], counts: { "N2.stores": ZERO } },
        { blockers: [], counts: { "N2.stores": ZERO } },
        { blockers: [], counts: { "N2.stores": ZERO } },
      ]);
      expect(
        await readdir(join(f.staging.state, "agent-service"))
      ).toStrictEqual([]);
    });
  });

  it("stages v5 to v6 with read-only source, zero leaked paths, and idempotent repeat", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      const srcBefore = await readFile(f.sourceDbPath);
      await chmod(f.sourceDbPath, READ_ONLY_MODE);
      const inspected = await inspectNamingStore(f.source);
      const staged = await stageNamingStore(f.source, f.staging);
      const bytesAfterFirst = await readFile(f.stagedDbPath);
      const repeated = await stageNamingStore(f.source, f.staging);
      expect([inspected, staged, repeated.blockers]).toStrictEqual([
        { blockers: [], counts: EXPECTED_RICH_COUNTS },
        inspected,
        [],
      ]);
      expect(JSON.stringify([inspected, staged])).not.toContain(f.base);
      expect([
        await readFile(f.sourceDbPath),
        await readFile(f.stagedDbPath),
      ]).toStrictEqual([srcBefore, bytesAfterFirst]);
    });
  });
});

describe("naming-store-step N2 remapping and table migrations", () => {
  it("remaps only legacy agent service paths to finalState and migrates request tables", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      expect(
        (await stageNamingStore(f.source, f.staging)).blockers
      ).toStrictEqual([]);
      expect((await verifyNamingStore(f.staging)).blockers).toStrictEqual([]);
      expect(readVersion(f.stagedDbPath)).toBe(V6);
      expect(
        queryValues(
          f.stagedDbPath,
          "select id, folder, coalesce(session, 'NONE'), coalesce(link, 'NONE') from agent order by id"
        )
      ).toStrictEqual(expectedAgentsAfter(f.finalState));
      expect(
        queryValues(
          f.stagedDbPath,
          "select id, opened_by, notes_path from assignment order by id"
        )
      ).toStrictEqual(expectedAssignmentsAfter(f.finalState));
      expect(
        queryValues(
          f.stagedDbPath,
          "select request_id, assignment_id from request_owner order by request_id"
        )
      ).toStrictEqual([
        ["dec_1", "asg_desk"],
        ["dec_2", "asg_owner"],
      ]);
      expect(
        queryValues(
          f.stagedDbPath,
          "select request_id, assignment_id, turn_id, approve_option from spending_stop_request order by request_id"
        )
      ).toStrictEqual([["dec_stop_1", "asg_desk", ONE, "keep_going"]]);
    });
  });
});

describe("naming-store-step N2 Claude sessions, constraints, and live readers", () => {
  it("resets Claude sessions, preserves transcripts, enforces v6 CHECK, and opens with the current reader", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      await stageNamingStore(f.source, f.staging);
      expect(
        queryValues(
          f.stagedDbPath,
          "select ref, runtime, ended_at is not null, coalesce(why_ended, 'NONE') from session order by ref"
        )
      ).toStrictEqual([
        ["claude-live-1", "claude", ONE, "migration"],
        ["claude-main-1", "claude", ONE, "migration"],
        ["claude-park-fb", "claude", ONE, "migration"],
        ["claude-park-rt", "claude", ONE, "migration"],
        ["claude-stop-1", "claude", ONE, "migration"],
        ["codex-live-1", "codex", ZERO, "NONE"],
      ]);
      expect(
        queryValues(
          f.stagedDbPath,
          "select matter_id, coalesce(session, 'NONE'), lease from matter_work order by matter_id"
        )
      ).toStrictEqual([
        ["matter_1", "NONE", "idle"],
        ["matter_2", "codex-live-1", "idle"],
      ]);
      expect(
        queryValues(f.stagedDbPath, "select ask, failed from move order by ask")
      ).toStrictEqual([["ask_m1", "agent_service_full"]]);
      expect(STORE_VERSION).toBe(V6 + ONE);
      expect(() => openAgentServiceStore(f.sourceDbPath)).toThrow(NOT_MIGRATED);
      expect(() => openAgentServiceStore(f.stagedDbPath)).toThrow(NOT_MIGRATED);
      const copyPath = join(f.base, "probe.sqlite");
      await copyFile(f.stagedDbPath, copyPath);
      expect(() =>
        runSqlOnPath(copyPath, (db: Database): void => {
          db.run(
            "insert into assignment (id, agent_id, opened_at, opened_by, wait_until, notes_path) values ('asg_bad', 'agt_claude', ?1, 'desk', ?1, '')",
            [AT]
          );
        })
      ).toThrow();
    });
  });
});

describe("naming-store-step N2 pre-v5 and pre-anchor refusals", () => {
  it("refuses pre-v5 stores without changing any old open turn", async () => {
    await withFixture(
      (db: Database): void => seedPreAnchorOpenTurn(db, V4),
      async (f: Fixture): Promise<void> => {
        const before = await readFile(f.stagedDbPath);
        const inspected = await inspectNamingStore(f.source);
        const staged = await stageNamingStore(f.source, f.staging);
        expect(blockerCodesOf(inspected)).toContain("store_version_pre_v5");
        expect(blockerCodesOf(staged)).toContain("store_version_pre_v5");
        expect(await readFile(f.stagedDbPath)).toStrictEqual(before);
        expect(
          queryValues(
            f.stagedDbPath,
            "select id, coalesce(ended_at, 'OPEN'), coalesce(outcome, 'NONE') from turn"
          )
        ).toStrictEqual([[ONE, "OPEN", "NONE"]]);
      }
    );
  });

  it("refuses v5-stamped pre-anchor rows without closing old open turns", async () => {
    await withFixture(
      (db: Database): void => seedPreAnchorOpenTurn(db, V5),
      async (f: Fixture): Promise<void> => {
        const before = await readFile(f.stagedDbPath);
        const staged = await stageNamingStore(f.source, f.staging);
        expect(blockerCodesOf(staged)).toContain("pre_anchor_rows_present");
        expect(await readFile(f.stagedDbPath)).toStrictEqual(before);
        expect(
          queryValues(
            f.stagedDbPath,
            "select id, coalesce(ended_at, 'OPEN'), coalesce(outcome, 'NONE') from turn"
          )
        ).toStrictEqual([[ONE, "OPEN", "NONE"]]);
        expect(
          queryValues(
            f.stagedDbPath,
            "select id, coalesce(closed_at, 'OPEN') from assignment"
          )
        ).toStrictEqual([["asg_open", "OPEN"]]);
      }
    );
  });
});

describe("naming-store-step N2 in-flight and rollback safety", () => {
  it("refuses v5 stores with open turns, running leases, or unfinished moves", async () => {
    await withFixture(
      (db: Database, roots: RootsPair): void => {
        seedRichV5(db, roots);
        db.run(
          "insert into turn (id, agent_id, assignment_id, cause, started_at, ended_at) values (99, 'agt_claude', 'asg_desk', 'event', ?1, null)",
          [LATER]
        );
        db.run(
          "update matter_work set lease = 'running' where matter_id = 'matter_1'"
        );
        db.run(
          "insert into move (ask, agent_id, assignment_id, to_runtime, asked_at) values ('ask_inflight', 'agt_claude', 'asg_desk', 'pi', ?1)",
          [LATER]
        );
      },
      async (f: Fixture): Promise<void> => {
        const before = await readFile(f.stagedDbPath);
        const codes = blockerCodesOf(
          await stageNamingStore(f.source, f.staging)
        );
        expect(codes).toContain("open_turn_present");
        expect(codes).toContain("running_matter_lease");
        expect(codes).toContain("in_flight_move_present");
        expect(await readFile(f.stagedDbPath)).toStrictEqual(before);
      }
    );
  });

  it("rolls back atomically on mid-transaction failure leaving staged v5 intact", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run(
          "create trigger fail_agent_update before update on agent begin select raise(abort, 'injected_mid_tx_failure'); end"
        );
      });
      const staged = await stageNamingStore(f.source, f.staging);
      expect(blockerCodesOf(staged)).toStrictEqual(["step_transaction_failed"]);
      expect(readVersion(f.stagedDbPath)).toBe(V5);
      expect(
        queryValues(
          f.stagedDbPath,
          "select name from sqlite_master where type = 'table' and name in ('decision_owner','spending_stop_decision','request_owner','spending_stop_request') order by name"
        )
      ).toStrictEqual([["decision_owner"], ["spending_stop_decision"]]);
      expect(
        queryValues(
          f.stagedDbPath,
          "select session from agent where id = 'agt_claude'"
        )
      ).toStrictEqual([["claude-live-1"]]);
    });
  });
});

describe("naming-store-step N2 version, schema, and path integrity refusals", () => {
  it("refuses unknown versions and mixed v5/v6 schema tables", async () => {
    await withFixture(
      (db: Database): void => {
        db.run(`pragma user_version = ${V7}`);
      },
      async (f: Fixture): Promise<void> => {
        expect(
          blockerCodesOf(await inspectNamingStore(f.source))
        ).toStrictEqual(["store_version_unknown"]);
        expect(
          blockerCodesOf(await verifyNamingStore(f.staging))
        ).toStrictEqual(["store_version_unknown"]);
      }
    );
    await withFixture(
      (db: Database, roots: RootsPair): void => {
        seedRichV5(db, roots);
        db.run(
          "create table request_owner (request_id text primary key, assignment_id text not null)"
        );
      },
      async (f: Fixture): Promise<void> => {
        expect(blockerCodesOf(await inspectNamingStore(f.source))).toContain(
          "mixed_schema_tables"
        );
      }
    );
  });

  it("refuses mixed paths, traversal under the legacy agent service root, and orphan references", async () => {
    await withFixture(
      (db: Database, roots: RootsPair): void => {
        seedRichV5(db, roots);
        db.run("update agent set folder = ?1 where id = 'agt_claude'", [
          join(roots.finalState, "agent-service", "agents", "agt_claude"),
        ]);
      },
      async (f: Fixture): Promise<void> => {
        expect(blockerCodesOf(await inspectNamingStore(f.source))).toContain(
          "mixed_store_paths"
        );
      }
    );
    await withFixture(
      (db: Database, roots: RootsPair): void => {
        seedRichV5(db, roots);
        db.run("update agent set folder = ?1 where id = 'agt_claude'", [
          `${join(roots.finalState, "desk", "agents")}/../../escape`,
        ]);
        db.run(
          "insert into decision_owner (decision_id, assignment_id) values ('dec_orphan', 'asg_missing')"
        );
      },
      async (f: Fixture): Promise<void> => {
        const codes = blockerCodesOf(await inspectNamingStore(f.source));
        expect(codes).toContain("invalid_stored_path");
        expect(codes).toContain("orphan_reference_present");
      }
    );
  });
});

describe("naming-store-step N2 collisions, interrupted inputs, and verify checks", () => {
  it("refuses overlapping roots, mixed store files, and symlinks", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      expect(
        blockerCodesOf(await stageNamingStore(f.source, f.source))
      ).toStrictEqual(["overlapping_roots"]);
      await mkdir(join(f.source.state, "agent-service"), { recursive: true });
      await copyFile(
        f.sourceDbPath,
        join(f.source.state, "agent-service", "agent-service.sqlite")
      );
      expect(blockerCodesOf(await inspectNamingStore(f.source))).toStrictEqual([
        "mixed_store_paths",
      ]);
    });
    await withFixture(undefined, async (f: Fixture): Promise<void> => {
      const realFile = join(f.base, "real.sqlite");
      await writeFile(realFile, "");
      await symlink(realFile, f.sourceDbPath);
      expect(blockerCodesOf(await inspectNamingStore(f.source))).toStrictEqual([
        "symlink_path",
      ]);
    });
  });

  it("refuses corrupt inputs, leftover journals, and mismatched staged copies", async () => {
    await withFixture(undefined, async (f: Fixture): Promise<void> => {
      await writeFile(f.sourceDbPath, "not-a-sqlite-file");
      await writeFile(f.stagedDbPath, "not-a-sqlite-file");
      const report = await stageNamingStore(f.source, f.staging);
      expect(blockerCodesOf(report)).toStrictEqual([
        "store_corrupt_or_unreadable",
      ]);
      expect(JSON.stringify(report)).not.toContain(f.base);
    });
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      await writeFile(`${f.stagedDbPath}-journal`, "partial");
      expect(
        blockerCodesOf(await stageNamingStore(f.source, f.staging))
      ).toStrictEqual(["unclean_store_journal"]);
    });
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run("delete from decision_owner where decision_id = 'dec_2'");
      });
      expect(
        blockerCodesOf(await stageNamingStore(f.source, f.staging))
      ).toStrictEqual(["staged_source_mismatch"]);
      expect(readVersion(f.stagedDbPath)).toBe(V5);
    });
  });
});

describe("naming-store-step N2 verifyNamingStore tamper detection", () => {
  it("catches unmigrated v5 stores, missing v6 indexes, leaked staging paths, and lingering Claude sessions", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      expect(blockerCodesOf(await verifyNamingStore(f.staging))).toStrictEqual([
        "store_version_not_v6",
      ]);
      await stageNamingStore(f.source, f.staging);
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run("drop index assignment_by_opened");
      });
      expect(blockerCodesOf(await verifyNamingStore(f.staging))).toContain(
        "v6_index_missing"
      );
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run(
          "create index assignment_by_opened on assignment (opened_by, opened_at)"
        );
        db.run(
          "update agent set folder = ?1, session = 'stale-claude' where id = 'agt_claude'",
          [join(f.staging.state, "agent-service", "agents", "agt_claude")]
        );
      });
      const codes = blockerCodesOf(await verifyNamingStore(f.staging));
      expect(codes).toContain("staging_path_leaked");
      expect(codes).toContain("claude_resumable_session_remaining");
    });
  });
});

describe("naming-store-step N2 hardlink and sidecar guards", () => {
  it("rejects source-to-staged and external hardlinks before opening SQLite without mutating source", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      const srcBefore = await readFile(f.sourceDbPath);
      await rm(f.stagedDbPath);
      await link(f.sourceDbPath, f.stagedDbPath);
      const report = await stageNamingStore(f.source, f.staging);
      expect(blockerCodesOf(report)).toStrictEqual(["hardlink_store_file"]);
      expect(readVersion(f.sourceDbPath)).toBe(V5);
      expect(await readFile(f.sourceDbPath)).toStrictEqual(srcBefore);
    });
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      await link(f.stagedDbPath, join(f.base, "extra-hardlink.sqlite"));
      expect(
        blockerCodesOf(await stageNamingStore(f.source, f.staging))
      ).toStrictEqual(["hardlink_store_file"]);
      expect(blockerCodesOf(await verifyNamingStore(f.staging))).toStrictEqual([
        "hardlink_store_file",
      ]);
      expect(readVersion(f.stagedDbPath)).toBe(V5);
    });
  });

  it("rejects -shm and symlink sidecars on source or staging without mutating source", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      const srcBefore = await readFile(f.sourceDbPath);
      await writeFile(`${f.stagedDbPath}-shm`, "shm-bytes");
      expect(
        blockerCodesOf(await stageNamingStore(f.source, f.staging))
      ).toStrictEqual(["unclean_store_journal"]);
      await writeFile(`${f.sourceDbPath}-shm`, "shm-bytes");
      expect(blockerCodesOf(await inspectNamingStore(f.source))).toStrictEqual([
        "unclean_store_journal",
      ]);
      expect(await readFile(f.sourceDbPath)).toStrictEqual(srcBefore);
    });
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      await symlink(f.sourceDbPath, `${f.stagedDbPath}-wal`);
      expect(blockerCodesOf(await verifyNamingStore(f.staging))).toStrictEqual([
        "symlink_path",
        "unclean_store_journal",
      ]);
    });
  });
});

describe("naming-store-step N2 full content parity", () => {
  it("rejects same-count content and ownership mutations before conversion without leaking values", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run("update agent set brief = 'different' where id = 'agt_claude'");
      });
      const report = await stageNamingStore(f.source, f.staging);
      expect(blockerCodesOf(report)).toStrictEqual(["staged_source_mismatch"]);
      expect(JSON.stringify(report)).not.toContain("different");
      expect(readVersion(f.stagedDbPath)).toBe(V5);
    });
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run(
          "update decision_owner set assignment_id = 'asg_owner' where decision_id = 'dec_1'"
        );
      });
      expect(
        blockerCodesOf(await stageNamingStore(f.source, f.staging))
      ).toStrictEqual(["staged_source_mismatch"]);
      expect(readVersion(f.stagedDbPath)).toBe(V5);
    });
  });

  it("rejects same-count content, ownership, and closed-session mutations on v6 repeat", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      expect(
        blockerCodesOf(await stageNamingStore(f.source, f.staging))
      ).toStrictEqual([]);
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run(
          "update agent set brief = 'different-v6' where id = 'agt_codex'"
        );
      });
      const r1 = await stageNamingStore(f.source, f.staging);
      expect(blockerCodesOf(r1)).toStrictEqual(["parity_mismatch"]);
      expect(JSON.stringify(r1)).not.toContain("different-v6");
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run(
          "update agent set brief = 'codex worker' where id = 'agt_codex'"
        );
        db.run(
          "update request_owner set assignment_id = 'asg_owner' where request_id = 'dec_1'"
        );
      });
      expect(
        blockerCodesOf(await stageNamingStore(f.source, f.staging))
      ).toStrictEqual(["parity_mismatch"]);
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run(
          "update request_owner set assignment_id = 'asg_desk' where request_id = 'dec_1'"
        );
        db.run(
          "update session set ended_at = '2026-01-01T00:00:00.000Z' where ref = 'claude-park-rt'"
        );
      });
      expect(
        blockerCodesOf(await stageNamingStore(f.source, f.staging))
      ).toStrictEqual(["parity_mismatch"]);
    });
  });
});

const RESERVED_AGENT_SQL =
  "insert into agent (id, brief, runtime, folder, status, created_at) values ('agent_service', 'collision', 'codex', '/ext', 'active', ?1)";

describe("naming-store-step N2 reserved IDs and shared runner", () => {
  it("rejects reserved agent ID collisions before rewriting and on v6 verify or repeat", async () => {
    await withFixture(
      (db: Database, roots: RootsPair): void => {
        seedRichV5(db, roots);
        db.run(RESERVED_AGENT_SQL, [AT]);
      },
      async (f: Fixture): Promise<void> => {
        const ins = await inspectNamingStore(f.source);
        const stg = await stageNamingStore(f.source, f.staging);
        expect(blockerCodesOf(ins)).toContain("reserved_name_collision");
        expect(blockerCodesOf(stg)).toContain("reserved_name_collision");
        expect(readVersion(f.stagedDbPath)).toBe(V5);
      }
    );
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      await stageNamingStore(f.source, f.staging);
      runSqlOnPath(f.stagedDbPath, (db: Database) => {
        db.run(RESERVED_AGENT_SQL, [AT]);
      });
      const ver = await verifyNamingStore(f.staging);
      const rep = await stageNamingStore(f.source, f.staging);
      expect(blockerCodesOf(ver)).toContain("reserved_name_collision");
      expect(blockerCodesOf(rep)).toContain("reserved_name_collision");
    });
  });

  it("stamps NAMING_STORE_VERSION via shared runner without live backups or sidecars", async () => {
    await withFixture(seedRichV5, async (f: Fixture): Promise<void> => {
      const staged = await stageNamingStore(f.source, f.staging);
      const files = await readdir(join(f.staging.state, "agent-service"));
      expect(NAMING_STORE_VERSION).toBe(STORE_STEPS.length + ONE);
      expect(blockerCodesOf(staged)).toStrictEqual([]);
      expect(readVersion(f.stagedDbPath)).toBe(NAMING_STORE_VERSION);
      expect(files).toStrictEqual(["agent-service.sqlite"]);
    });
  });
});
