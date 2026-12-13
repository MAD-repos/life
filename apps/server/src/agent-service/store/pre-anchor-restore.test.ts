import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  link,
  mkdtemp,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { STORE_VERSION } from "../../agent-service-reads/agent-service-shape";
import { sha256Hex, sha256Of } from "../../core/hash";
import { APP_FOLDERS } from "../../core/platform";
import { copyDb, openWritable } from "../../core/sqlite";
import { rehearseNaming } from "../../host/backups/final-migration";
import { inspectNaming, stageNaming, verifyNaming } from "../naming-migration";
import {
  B1_HIST_TEXT,
  B1_TARGET_TEXT,
  buildFixture,
  buildV0Snapshot,
  jsonlOf,
  stateOf,
} from "../test-support/restore-snapshot";
import { openAgentServiceStore } from "./agent-service-writes";
import type {
  PreAnchorRestoreInspectResult,
  StagedPreAnchorRestoreInput,
  StagedPreAnchorRestoreResult,
} from "./pre-anchor-restore";
import {
  inspectPreAnchorStoreRestore,
  stagePreAnchorStoreRestore,
} from "./pre-anchor-restore";
import b1 from "./pre-anchor-restore-fixture.json" with { type: "json" };
import { stageServiceHistory } from "./preserve-service-history";
import { rehearseStoreRestore } from "./rehearse-store-restore";
import {
  agentServiceAnchorsStep,
  askToldStep,
  runStoreSteps,
  schemaCompleteStep,
  storeIndexesStep,
  turnMatterStep,
} from "./store-step";

type MakeDir = (prefix: string) => Promise<string>;

const AT = "2026-12-01T09:00:00.000Z";
const WAIT_MS = 5000;
const MODE_MOD = 0o1000;
const PRIVATE_MODE = 0o700;
const BAD_VERSION_HIGH: number = STORE_VERSION + 1;
const V2_VERSION = 2;
const openEvt = (
  id: string,
  matterId: string,
  ref: string
): Record<string, unknown> => ({
  at: "2026-07-10T09:00:00.000Z",
  by: "code",
  goal: `Goal for ${matterId}`,
  id,
  kind: "opened",
  matterId,
  origin: "inferred",
  people: [],
  primary: { at: "2026-07-10T09:00:00.000Z", ref },
  projects: [],
});
const stepEvt = (
  id: string,
  matterId: string,
  ref: string
): Record<string, unknown> => ({
  at: "2026-07-15T09:00:00.000Z",
  by: "code",
  id,
  kind: "step",
  matterId,
  owes: "life",
  refs: [{ at: "2026-07-15T09:00:00.000Z", ref }],
  stepKind: "to_do",
  text: "Follow up on step",
});
const mergeEvt = (
  id: string,
  matterId: string,
  into: string
): Record<string, unknown> => ({
  at: "2026-07-16T09:00:00.000Z",
  by: "code",
  id,
  into,
  kind: "merged_into",
  matterId,
});

const codesOf = (
  r: PreAnchorRestoreInspectResult | StagedPreAnchorRestoreResult
): string[] =>
  r.ok ? [] : r.blockers.map((x: { code: string }): string => x.code);
const uniqueCodesOf = (r: StagedPreAnchorRestoreResult): string[] =>
  Array.from(new Set(codesOf(r)));

const withTempRoot = async <T>(
  fn: (make: MakeDir) => Promise<T>
): Promise<T> => {
  const created: string[] = [];
  const make = async (prefix: string): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    created.push(dir);
    return dir;
  };
  try {
    return await fn(make);
  } finally {
    await Promise.all(
      created.map(
        (d: string): Promise<void> => rm(d, { force: true, recursive: true })
      )
    );
  }
};

const isSourcePreserved = async (
  fx: StagedPreAnchorRestoreInput
): Promise<boolean> => {
  const [dbSha, histSha] = await Promise.all([
    sha256Of(fx.backup.database.path),
    sha256Of(fx.backup.historicalMatterLog.path),
  ]);
  const db = new Database(fx.backup.database.path, { readonly: true });
  const rows = db
    .query<{ n: number }, []>(
      "select count(*) as n from turn where id = 41 and ended_at is null"
    )
    .all();
  db.close();
  return (
    dbSha === fx.backup.database.sha256 &&
    histSha === fx.backup.historicalMatterLog.sha256 &&
    rows[0]?.n === 1
  );
};

const runRawSql = (path: string, sql: readonly string[]): void => {
  const db = openWritable(path, WAIT_MS, { strict: true });
  db.run(`${sql.join(";\n")};`);
  db.close();
};

const makeSteppedSnapshot = async (
  make: MakeDir,
  version: number,
  postSql: readonly string[] = []
): Promise<StagedPreAnchorRestoreInput> => {
  const fx = await buildFixture(make);
  const dir = await make("life-b1-stepped-");
  const [raw, snap] = [join(dir, "raw.sqlite"), join(dir, "stepped.sqlite")];
  copyDb(fx.backup.database.path, raw);
  runStoreSteps(
    raw,
    dir,
    [
      agentServiceAnchorsStep(fx.backup.historicalMatterLog.path),
      askToldStep,
      storeIndexesStep,
      schemaCompleteStep,
      turnMatterStep,
    ].slice(0, version)
  );
  if (postSql.length > 0) {
    runRawSql(raw, postSql);
  }
  copyDb(raw, snap);
  return {
    ...fx,
    backup: {
      ...fx.backup,
      database: { path: snap, sha256: await sha256Of(snap) },
    },
    stagingDir: await make("life-b1-stage-"),
  };
};

const runSymlinkChecks = async (make: MakeDir): Promise<unknown> => {
  const fx = await buildFixture(make);
  const symDir = await make("life-b1-sym-");
  const [dbSym, histSym, stageSym] = [
    join(symDir, "db.sqlite"),
    join(symDir, "h.jsonl"),
    join(symDir, "stage"),
  ];
  await Promise.all([
    symlink(fx.backup.database.path, dbSym),
    symlink(fx.backup.historicalMatterLog.path, histSym),
    symlink(fx.stagingDir, stageSym),
  ]);
  const results = await Promise.all([
    stagePreAnchorStoreRestore({
      ...fx,
      backup: {
        ...fx.backup,
        database: { path: dbSym, sha256: fx.backup.database.sha256 },
      },
    }),
    stagePreAnchorStoreRestore({
      ...fx,
      backup: {
        ...fx.backup,
        historicalMatterLog: {
          path: histSym,
          sha256: fx.backup.historicalMatterLog.sha256,
        },
      },
    }),
    stagePreAnchorStoreRestore({ ...fx, stagingDir: stageSym }),
  ]);
  return [
    results.map(codesOf),
    await readdir(fx.stagingDir),
    await isSourcePreserved(fx),
  ];
};

const runSidecarChecks = async (
  fx: StagedPreAnchorRestoreInput,
  cleanStage: string
): Promise<[string[], string[]]> => {
  const [walPath, shmPath] = [
    `${fx.backup.database.path}-wal`,
    `${fx.backup.database.path}-shm`,
  ];
  await writeFile(walPath, "");
  const withWal = await stagePreAnchorStoreRestore({
    ...fx,
    stagingDir: cleanStage,
  });
  await rm(walPath, { force: true });
  await writeFile(shmPath, "x");
  const withShm = await stagePreAnchorStoreRestore({
    ...fx,
    stagingDir: cleanStage,
  });
  await rm(shmPath, { force: true });
  return [codesOf(withWal), codesOf(withShm)];
};

const runSameCountHashChecks = async (make: MakeDir): Promise<unknown> => {
  const fx = await buildFixture(make);
  const altHist = B1_HIST_TEXT.replace(
    "Renew lease terms",
    "Renew lease termX"
  );
  const altTarget = B1_TARGET_TEXT.replace(
    "Finalize lease renewal",
    "Finalize lease renewaX"
  );
  const dir = dirname(fx.backup.database.path);
  const [altHistPath, altTargetPath] = [
    join(dir, "alt-h.jsonl"),
    join(dir, "alt-t.jsonl"),
  ];
  const altDb = await buildV0Snapshot(make, [
    "update agent set brief = 'c' where id = 'agt_v'",
  ]);
  await Promise.all([
    writeFile(altHistPath, altHist),
    writeFile(altTargetPath, altTarget),
  ]);
  const results = await Promise.all([
    stagePreAnchorStoreRestore({
      ...fx,
      backup: {
        ...fx.backup,
        database: { path: altDb.path, sha256: fx.backup.database.sha256 },
      },
    }),
    stagePreAnchorStoreRestore({
      ...fx,
      backup: {
        ...fx.backup,
        historicalMatterLog: {
          path: altHistPath,
          sha256: fx.backup.historicalMatterLog.sha256,
        },
      },
    }),
    stagePreAnchorStoreRestore({
      ...fx,
      target: {
        kind: "matter-log",
        path: altTargetPath,
        sha256: fx.target.sha256,
      },
    }),
  ]);
  return [
    altHist.length === B1_HIST_TEXT.length,
    altTarget.length === B1_TARGET_TEXT.length,
    results.map(codesOf),
  ];
};

const runMalformedChecks = async (
  fx: StagedPreAnchorRestoreInput
): Promise<string[][]> => {
  const dir = dirname(fx.backup.database.path);
  const [badJson, badSchema, badDb] = [
    join(dir, "bad.jsonl"),
    join(dir, "schema.jsonl"),
    join(dir, "corrupt.sqlite"),
  ];
  await Promise.all([
    writeFile(badJson, "{not-json}\n"),
    writeFile(badSchema, '{"kind":"unknown"}\n'),
    writeFile(badDb, "not-sqlite"),
  ]);
  const withDb = (
    path: string,
    sha256: string
  ): StagedPreAnchorRestoreInput => ({
    ...fx,
    backup: { ...fx.backup, database: { path, sha256 } },
  });
  const withHist = (
    path: string,
    sha256: string
  ): StagedPreAnchorRestoreInput => ({
    ...fx,
    backup: { ...fx.backup, historicalMatterLog: { path, sha256 } },
  });
  const inputs: StagedPreAnchorRestoreInput[] = [
    { ...fx, backup: { ...fx.backup, backupId: "  " } },
    { ...fx, target: { ...fx.target, sha256: "" } },
    withDb(join(dir, "missing.sqlite"), fx.backup.database.sha256),
    withDb(badDb, sha256Hex("not-sqlite")),
    withHist(badJson, sha256Hex("{not-json}\n")),
    withHist(badSchema, sha256Hex('{"kind":"unknown"}\n')),
  ];
  return (await Promise.all(inputs.map(stagePreAnchorStoreRestore))).map(
    codesOf
  );
};

const M1 = "matter_00000000b101";
const M2 = "matter_00000000b102";
const M3 = "matter_00000000b103";
const M99 = "matter_00000000b199";
const STEP_JUL = "msg:gmail|b1-jul-step";
const GRAPH_OPTS: NonNullable<Parameters<typeof buildFixture>[1]>[] = [
  { deleted: STEP_JUL },
  { histText: jsonlOf([openEvt("mev_00000000b201", M2, "msg:gmail|other")]) },
  {
    histText: jsonlOf([
      openEvt("mev_00000000b211", M1, "msg:gmail|o1"),
      stepEvt("mev_00000000b212", M1, STEP_JUL),
      openEvt("mev_00000000b213", M2, "msg:gmail|o2"),
      stepEvt("mev_00000000b214", M2, STEP_JUL),
    ]),
  },
  {
    extraSql: [
      "insert into anchor (assignment_id, step, added_at) values ('asg_v', 'msg:gmail|b1-second', '2026-07-15T10:00:00.000Z')",
    ],
    histText: jsonlOf([
      ...b1.historicalLog,
      openEvt("mev_00000000b221", M3, "msg:gmail|o3"),
      stepEvt("mev_00000000b222", M3, "msg:gmail|b1-second"),
    ]),
    targetText: jsonlOf([
      ...b1.targetLog,
      openEvt("mev_00000000b223", M3, "msg:gmail|o3t"),
    ]),
  },
  {
    histText: jsonlOf([
      ...b1.historicalLog,
      mergeEvt("mev_00000000b231", M2, M1),
    ]),
  },
  {
    histText: jsonlOf([
      openEvt("mev_00000000b241", M1, "msg:gmail|o1"),
      stepEvt("mev_00000000b242", M1, STEP_JUL),
      mergeEvt("mev_00000000b243", M1, "matter_00000000dead"),
    ]),
  },
  {
    targetText: jsonlOf([
      ...b1.targetLog,
      openEvt("mev_00000000b251", M99, "msg:gmail|o99"),
      mergeEvt("mev_00000000b252", M2, M99),
    ]),
  },
  { targetText: jsonlOf([...b1.targetLog, b1.closedTarget]) },
];
const buildGraphCases = (
  make: MakeDir
): Promise<StagedPreAnchorRestoreInput[]> =>
  Promise.all(GRAPH_OPTS.map((opts) => buildFixture(make, opts)));

const runMultiHopScenario = async (make: MakeDir): Promise<unknown> => {
  const fx = await buildFixture(make, {
    extraSql: [
      "insert into anchor (assignment_id, step, added_at) values ('asg_v', 'msg:gmail|b1-hop2', '2026-07-15T10:00:00.000Z')",
      `insert into agent (id, brief, runtime, folder, status, role, created_at) values ('agt_ins', 'b', 'fake', '/', 'active', null, '${AT}')`,
      `insert into assignment (id, agent_id, opened_at, opened_by, notes_path, wait_until) values ('asg_ins', 'agt_ins', '${AT}', 'owner', '', '${AT}')`,
      `insert into anchor (assignment_id, step, added_at) values ('asg_ins', 'ins_00000000b101', '${AT}')`,
    ],
    histText: jsonlOf([
      ...b1.historicalLog,
      stepEvt("mev_00000000b261", "matter_00000000b102", "msg:gmail|b1-hop2"),
      openEvt("mev_00000000b262", "matter_00000000b103", "msg:gmail|o3"),
      mergeEvt(
        "mev_00000000b263",
        "matter_00000000b102",
        "matter_00000000b103"
      ),
    ]),
    targetText: jsonlOf([
      openEvt("mev_00000000b264", "matter_00000000b103", "msg:gmail|t3"),
    ]),
  });
  const res = await stagePreAnchorStoreRestore(fx);
  const [dirMode, files] = [
    (await stat(fx.stagingDir)).mode % MODE_MOD,
    await readdir(fx.stagingDir),
  ];
  const hasSidecars = files.some(
    (f: string): boolean =>
      f.endsWith("-wal") || f.endsWith("-shm") || f.endsWith("-journal")
  );
  const stagedDb = res.ok
    ? new Database(res.stagedStorePath, { readonly: true })
    : undefined;
  const rows = stagedDb
    ?.query(
      "select id, coalesce(matter_id, 'none') as m, closed_at is not null as c from assignment order by id"
    )
    .all();
  stagedDb?.close();
  return [
    res.ok,
    res.ok ? res.resolvedAssignments : [],
    dirMode,
    hasSidecars,
    rows,
    await isSourcePreserved(fx),
  ];
};

const reopenAndRepeat = (
  res: StagedPreAnchorRestoreResult,
  dir: string
): void => {
  if (res.ok) {
    openAgentServiceStore(res.stagedStorePath).close();
    runStoreSteps(res.stagedStorePath, dir);
  }
};

const runRestartScenario = async (make: MakeDir): Promise<unknown> => {
  const fx = await buildFixture(make);
  await writeFile(
    join(fx.stagingDir, "desk.sqlite"),
    "partial-interrupted-bytes"
  );
  const dirty = await stagePreAnchorStoreRestore(fx);
  await rm(fx.stagingDir, { force: true, recursive: true });
  const [repeatDir, v2Fx] = await Promise.all([
    make("life-b1-repeat-"),
    makeSteppedSnapshot(make, V2_VERSION),
  ]);
  const [run1, run2, fromV2] = await Promise.all([
    stagePreAnchorStoreRestore(fx),
    stagePreAnchorStoreRestore({ ...fx, stagingDir: repeatDir }),
    stagePreAnchorStoreRestore(v2Fx),
  ]);
  reopenAndRepeat(run1, fx.stagingDir);
  const backups = (await readdir(fx.stagingDir)).filter((f: string): boolean =>
    f.startsWith("desk-before-")
  ).length;
  return [
    codesOf(dirty),
    run1.ok ? [run1.version, stateOf(run1.stagedStorePath)] : run1,
    run2.ok ? [run2.version, stateOf(run2.stagedStorePath)] : run2,
    fromV2.ok ? [fromV2.initialVersion, fromV2.version] : fromV2,
    backups,
    await isSourcePreserved(fx),
  ];
};

const runAliasChecks = async (make: MakeDir): Promise<unknown> => {
  const fx = await buildFixture(make);
  const aliasToSrc = join(await make("life-b1-alias-"), "src-alias");
  await symlink(dirname(fx.backup.database.path), aliasToSrc);
  const res = await Promise.all([
    stagePreAnchorStoreRestore({
      ...fx,
      stagingDir: dirname(fx.backup.database.path),
    }),
    stagePreAnchorStoreRestore({
      ...fx,
      stagingDir: join(aliasToSrc, "nested-stage"),
    }),
    stagePreAnchorStoreRestore({
      ...fx,
      backup: {
        ...fx.backup,
        database: {
          ...fx.backup.database,
          path: join(aliasToSrc, "backup.sqlite"),
        },
      },
    }),
    stagePreAnchorStoreRestore({ ...fx, stagingDir: APP_FOLDERS.state }),
    stagePreAnchorStoreRestore({
      ...fx,
      stagingDir: join(APP_FOLDERS.data, "nested"),
    }),
  ]);
  return [res.map(codesOf), await isSourcePreserved(fx)];
};

const runVersionRefusals = async (make: MakeDir): Promise<string[][]> => {
  const snaps = await Promise.all([
    makeSteppedSnapshot(make, 0, [`pragma user_version = ${BAD_VERSION_HIGH}`]),
    makeSteppedSnapshot(make, 0, ["pragma user_version = 1"]),
    makeSteppedSnapshot(make, 1, ["pragma user_version = 2"]),
    makeSteppedSnapshot(make, STORE_VERSION - 1, [
      `pragma user_version = ${STORE_VERSION}`,
    ]),
  ]);
  return (await Promise.all(snaps.map(stagePreAnchorStoreRestore))).map(
    codesOf
  );
};

describe("pre-anchor restore preflight and link guards", () => {
  it("case pre-anchor-restore: inspectPreAnchorStoreRestore validates read-only without writes", async () => {
    const out = await withTempRoot(async (make: MakeDir) => {
      const fx = await buildFixture(make);
      return [
        await inspectPreAnchorStoreRestore(fx),
        await readdir(fx.stagingDir),
        await isSourcePreserved(fx),
      ];
    });
    expect(out).toStrictEqual([
      {
        initialVersion: 0,
        ok: true,
        resolvedAssignments: [
          { assignmentId: "asg_v", matterId: "matter_00000000b102" },
        ],
        targetVersion: STORE_VERSION,
      },
      [],
      true,
    ]);
  });

  it("case pre-anchor-restore: rejects hardlinked database before writable open and preserves source", async () => {
    const out = await withTempRoot(async (make: MakeDir) => {
      const fx = await buildFixture(make);
      await link(
        fx.backup.database.path,
        join(dirname(fx.backup.database.path), "hardlinked.sqlite")
      );
      return [
        codesOf(await stagePreAnchorStoreRestore(fx)),
        await readdir(fx.stagingDir),
        await isSourcePreserved(fx),
      ];
    });
    expect(out).toStrictEqual([["hardlink_rejected"], [], true]);
  });

  it("case pre-anchor-restore: rejects symlinked database, log and staging dir before writes", async () => {
    expect(await withTempRoot(runSymlinkChecks)).toStrictEqual([
      [["symlink_rejected"], ["symlink_rejected"], ["symlink_rejected"]],
      [],
      true,
    ]);
  });
});

describe("pre-anchor restore isolation, sidecars and hash checks", () => {
  it("case pre-anchor-restore: rejects root aliases, overlapping staging dir and app-state dir", async () => {
    expect(await withTempRoot(runAliasChecks)).toStrictEqual([
      [
        ["staging_overlaps_source"],
        ["symlink_rejected"],
        ["symlink_rejected"],
        ["invalid_staging_dir"],
        ["invalid_staging_dir"],
      ],
      true,
    ]);
  });

  it("case pre-anchor-restore: rejects shared SQLite sidecars and non-empty staging dir", async () => {
    const out = await withTempRoot(async (make: MakeDir) => {
      const fx = await buildFixture(make);
      await writeFile(join(fx.stagingDir, "keep-me.txt"), "untouched");
      const [nonEmpty, cleanStage] = [
        await stagePreAnchorStoreRestore(fx),
        await make("life-b1-clean-"),
      ];
      const [walCodes, shmCodes] = await runSidecarChecks(fx, cleanStage);
      return [
        codesOf(nonEmpty),
        await readdir(fx.stagingDir),
        walCodes,
        shmCodes,
        await readdir(cleanStage),
        await isSourcePreserved(fx),
      ];
    });
    expect(out).toStrictEqual([
      ["non_empty_staging_dir"],
      ["keep-me.txt"],
      ["sidecar_present"],
      ["sidecar_present"],
      [],
      true,
    ]);
  });

  it("case pre-anchor-restore: rejects same-count changed content via fresh hashes", async () => {
    expect(await withTempRoot(runSameCountHashChecks)).toStrictEqual([
      true,
      true,
      [
        ["database_hash_mismatch"],
        ["historical_log_hash_mismatch"],
        ["target_log_hash_mismatch"],
      ],
    ]);
  });
});

describe("pre-anchor restore spending attribution", () => {
  it("case pre-anchor-restore: closed history keeps the first shared ref's terminal spending matter", async () => {
    const result = await withTempRoot(async (make: MakeDir) => {
      const fx = await buildFixture(make, {
        extraSql: [
          "update assignment set closed_at = '2026-08-01T00:00:00.000Z' where id = 'asg_v'",
          "update turn set ended_at = '2026-08-01T00:00:00.000Z' where id = 41",
        ],
        histText: jsonlOf([
          ...b1.historicalLog,
          openEvt("mev_00000000b281", M3, "msg:gmail|o3"),
          stepEvt("mev_00000000b282", M3, STEP_JUL),
        ]),
      });
      const staged = await stagePreAnchorStoreRestore(fx);
      return staged.ok ? stateOf(staged.stagedStorePath) : staged;
    });
    expect(result).toMatchObject({ upgradeCursor: [[M2]] });
  });
});

describe("pre-anchor restore graph, manifest and version refusals", () => {
  it("case pre-anchor-restore: refuses malformed logs, missing or corrupt store, and invalid manifests", async () => {
    expect(
      await withTempRoot(async (make: MakeDir) =>
        runMalformedChecks(await buildFixture(make))
      )
    ).toStrictEqual([
      ["invalid_manifest"],
      ["invalid_target_evidence"],
      ["missing_store"],
      ["invalid_store"],
      ["malformed_historical_log"],
      ["malformed_historical_log"],
    ]);
  });

  it("case pre-anchor-restore: refuses unresolved, conflicting, ambiguous, cyclic, dangling and lost destinations", async () => {
    const out = await withTempRoot(async (make: MakeDir) => {
      const cases = await buildGraphCases(make);
      const results = await Promise.all(cases.map(stagePreAnchorStoreRestore));
      return {
        codes: results.map(uniqueCodesOf),
        preserved: await Promise.all(cases.map(isSourcePreserved)),
      };
    });
    expect(out).toStrictEqual({
      codes: [
        ["unresolved_anchor"],
        ["unresolved_anchor"],
        ["conflicting_ref"],
        ["ambiguous_destination"],
        ["merge_cycle"],
        ["dangling_merge"],
        ["lost_destination"],
        ["lost_destination"],
      ],
      preserved: GRAPH_OPTS.map((): boolean => true),
    });
  });

  it("case pre-anchor-restore: rejects invalid or skipped store versions before writes", async () => {
    expect(await withTempRoot(runVersionRefusals)).toStrictEqual([
      ["invalid_store_version"],
      ["skipped_store_version"],
      ["skipped_store_version"],
      ["skipped_store_version", "invalid_store_shape"],
    ]);
  });
});

describe("pre-anchor restore handoff to naming", (): void => {
  it("case pre-anchor-restore: the helper rehearsal preserves private store permissions through naming", async (): Promise<void> => {
    const { blockers, counts } = await rehearseNaming({
      inspectNaming,
      stageNaming,
      verifyNaming,
      rehearseStoreRestore,
      stageServiceHistory,
    });
    expect([
      blockers,
      counts["b1.stores"],
      counts["N2.stores"],
      counts["b3.stores"],
      counts["b4.stores"],
    ]).toStrictEqual([[], 1, 1, 1, 1]);
  });

  it("case pre-anchor-restore: naming refuses the preserved open turn without modifying either store", async (): Promise<void> => {
    const result = await withTempRoot(
      async (make: MakeDir): Promise<unknown> => {
        const fx = await buildFixture(make);
        const state = await make("life-b1-prepared-");
        const staged = await stagePreAnchorStoreRestore({
          ...fx,
          stagingDir: join(state, "desk"),
        });
        if (!staged.ok) {
          return staged.blockers;
        }
        const report = await inspectNaming({
          state,
          finalState: join(fx.stagingDir, "destination"),
          machine: await make("life-b1-machine-"),
          ownerData: await make("life-b1-data-"),
        });
        return [
          report.blockers,
          (await sha256Of(staged.stagedStorePath)) === staged.stagedStoreSha256,
          await isSourcePreserved(fx),
        ];
      }
    );
    expect(result).toStrictEqual([
      [{ step: "N2", code: "open_turn_present" }],
      true,
      true,
    ]);
  });
});
describe("pre-anchor restore multi-hop, restart and idempotence", (): void => {
  it("case pre-anchor-restore: supports multi-hop merges, converged anchors, intentions and private standalone output", async () => {
    expect(await withTempRoot(runMultiHopScenario)).toStrictEqual([
      true,
      [{ assignmentId: "asg_v", matterId: "matter_00000000b103" }],
      PRIVATE_MODE,
      false,
      [
        { c: 0, id: "asg_ins", m: "none" },
        { c: 0, id: "asg_v", m: "matter_00000000b103" },
      ],
      true,
    ]);
  });

  it("case pre-anchor-restore: proves coordinator restart by discarding partial scratch and replaying to identical v5", async () => {
    expect(await withTempRoot(runRestartScenario)).toStrictEqual([
      ["non_empty_staging_dir"],
      [STORE_VERSION, b1.expectedV5],
      [STORE_VERSION, b1.expectedV5],
      [V2_VERSION, STORE_VERSION],
      STORE_VERSION,
      true,
    ]);
  });
});
