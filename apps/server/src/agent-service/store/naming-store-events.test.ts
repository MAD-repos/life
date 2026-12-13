import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCursor } from "../../agent-service-reads/agent-service-read";
import { storeVersionOf } from "../../agent-service-reads/agent-service-shape";
import { clock, MIN } from "../../core/clock";
import type {
  MigrationReport,
  MigrationRoots,
} from "../../core/final-migration-contract";
import { AGENT_SERVICE_ID } from "../../core/life-names";
import {
  OWNER_REQUEST_ANSWERED,
  ownerRequestCursorOf,
  pollOwnerRequests,
} from "../../events/events";
import type { SubmittedRequestForOwner } from "../../memory/owner-requests/submitted-request-events";
import {
  OWNER_REQUESTS_VERSION,
  SubmittedRequestDetails,
} from "../../memory/owner-requests/submitted-request-events";
import { V5_SCHEMA } from "./migration-source-schema";
import {
  inspectNamingStore,
  stageNamingStore,
  verifyNamingStore,
} from "./naming-store-step";
import { NAMING_STORE_VERSION } from "./store-step";

const AT = "2026-12-10T10:00:00.000Z";
const LATER = "2026-12-10T11:00:00.000Z";
const V5 = 5;
const V6 = 6;
const FOUR = 4;
const FIVE = 5;
const READ_ONLY_MODE = 0o444;
const WRITABLE_MODE = 0o644;
const WAIT_EVENTS_JSON = JSON.stringify([
  { channels: ["whatsapp", "payment.booked"], person: "p_1" },
]);
const OPAQUE_ANSWERED_PAYLOAD = JSON.stringify({
  answer: { note: "keep decision.answered literal in text", options: ["yes"] },
  id: "dec_1",
});
const OPAQUE_SENT_BACK_PAYLOAD = JSON.stringify({
  id: "dec_5",
  note: "decision.sent_back opaque text",
});

interface Fixture {
  readonly base: string;
  readonly source: MigrationRoots;
  readonly sourceDbPath: string;
  readonly stagedDbPath: string;
  readonly staging: MigrationRoots;
}

const blockerCodesOf = (report: MigrationReport): string[] =>
  report.blockers.map((b) => b.code);

const readVersion = (dbPath: string): number => {
  const db = new Database(dbPath, { readonly: true, strict: true });
  try {
    return storeVersionOf(db);
  } finally {
    db.close();
  }
};

const queryValues = (dbPath: string, sql: string): unknown[][] => {
  const db = new Database(dbPath, { readonly: true, strict: true });
  try {
    return db.query<unknown[], []>(sql).values();
  } finally {
    db.close();
  }
};

const runSqlOnPath = (dbPath: string, fn: (db: Database) => void): void => {
  const db = new Database(dbPath, { strict: true });
  try {
    fn(db);
  } finally {
    db.close();
  }
};

const seedEventsV5 = (db: Database): void => {
  db.run(
    `insert into agent (id, brief, runtime, folder, status, created_at) values ('agt_1', 'worker', 'codex', '/ext/repo', 'active', '${AT}');
    insert into assignment (id, agent_id, opened_at, opened_by, wait_events, wait_until, notes_path) values ('asg_1', 'agt_1', '${AT}', 'desk', '${WAIT_EVENTS_JSON}', '${LATER}', '');
    insert into turn (id, agent_id, assignment_id, cause, started_at, begun_at, ended_at, outcome) values (1, 'agt_1', 'asg_1', 'answer', '${AT}', '${AT}', '${LATER}', 'waited');
    insert into turn_input (turn_id, source, ref, handed_at, applied_at) values (1, 'event', 'dec_1.answered@${AT}', '${AT}', '${LATER}');
    insert into event (assignment_id, event_id, name, payload, received_at, consumed_at, dropped_at) values
      ('asg_1', 'dec_1.answered', 'decision.answered', '${OPAQUE_ANSWERED_PAYLOAD}', '${AT}', '${LATER}', null),
      ('asg_1', 'dec_2.lapsed', 'decision.lapsed', '{"id":"dec_2"}', '${AT}', null, null),
      ('asg_1', 'dec_3.withdrawn', 'decision.withdrawn', '{"id":"dec_3"}', '${AT}', null, '${LATER}'),
      ('asg_1', 'dec_4.revision_asked', 'decision.revision_asked', '{"id":"dec_4"}', '${AT}', null, null),
      ('asg_1', 'dec_5.decision.sent_back', 'decision.sent_back', '${OPAQUE_SENT_BACK_PAYLOAD}', '${AT}', null, null),
      ('asg_1', 'msg_1', 'message.received', '{"text":"decision.answered"}', '${AT}', null, null),
      ('asg_1', 'cnt_1', 'draft.contested', '{"id":"dec_6"}', '${AT}', null, null);
    insert into cursor (name, value) values
      ('decision.answered', 'cur_ans_1'),
      ('decision.lapsed', 'cur_lap_1'),
      ('decision.withdrawn', 'cur_wd_1'),
      ('decision.revision_asked', 'cur_rev_1'),
      ('complaints', '42'),
      ('gate:sent_back', 'ep1 9'),
      ('message.received', 'cur_msg_1');`
  );
};

const buildFixture = (base: string): Fixture => {
  const finalState = join(base, "final", "state");
  const srcState = join(base, "source", "state");
  const stgState = join(base, "staging", "state");
  return {
    base,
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

const withEventFixture = async (
  extra: ((db: Database) => void) | undefined,
  run: (f: Fixture) => Promise<void>
): Promise<void> => {
  const f = buildFixture(await mkdtemp(join(tmpdir(), "life-n2-events-")));
  try {
    await Promise.all([
      mkdir(join(f.source.state, "desk"), { recursive: true }),
      mkdir(join(f.staging.state, "agent-service"), { recursive: true }),
    ]);
    runSqlOnPath(f.sourceDbPath, (db: Database): void => {
      db.run(V5_SCHEMA);
      db.run(`pragma user_version = ${V5}`);
      seedEventsV5(db);
      extra?.(db);
    });
    await copyFile(f.sourceDbPath, f.stagedDbPath);
    await run(f);
  } finally {
    await chmod(f.sourceDbPath, WRITABLE_MODE).catch(() => undefined);
    await rm(f.base, { force: true, recursive: true });
  }
};

const EXPECTED_EVENTS_AFTER: unknown[][] = [
  ["cnt_1", "draft.contested", '{"id":"dec_6"}', AT, "NONE", "NONE"],
  [
    "dec_1.answered",
    "requestForOwner.answered",
    OPAQUE_ANSWERED_PAYLOAD,
    AT,
    LATER,
    "NONE",
  ],
  [
    "dec_2.lapsed",
    "requestForOwner.lapsed",
    '{"id":"dec_2"}',
    AT,
    "NONE",
    "NONE",
  ],
  [
    "dec_3.withdrawn",
    "requestForOwner.withdrawn",
    '{"id":"dec_3"}',
    AT,
    "NONE",
    LATER,
  ],
  [
    "dec_4.revision_asked",
    "requestForOwner.revision_asked",
    '{"id":"dec_4"}',
    AT,
    "NONE",
    "NONE",
  ],
  [
    "dec_5.decision.sent_back",
    "requestForOwner.sent_back",
    OPAQUE_SENT_BACK_PAYLOAD,
    AT,
    "NONE",
    "NONE",
  ],
  [
    "msg_1",
    "message.received",
    '{"text":"decision.answered"}',
    AT,
    "NONE",
    "NONE",
  ],
];

const EXPECTED_CURSORS_AFTER: unknown[][] = [
  ["complaints", "42"],
  ["gate:sent_back", "ep1 9"],
  ["message.received", "cur_msg_1"],
  ["requestForOwner.answered", "cur_ans_1"],
  ["requestForOwner.lapsed", "cur_lap_1"],
  ["requestForOwner.revision_asked", "cur_rev_1"],
  ["requestForOwner.withdrawn", "cur_wd_1"],
];

describe("naming-store-step N2 queued owner-request events and cursors", () => {
  it("migrates all five event names and polling cursors at v6 while preserving IDs, delivery state, payloads, and wait filters", async () => {
    await withEventFixture(undefined, async (f: Fixture): Promise<void> => {
      const srcBefore = await readFile(f.sourceDbPath);
      await chmod(f.sourceDbPath, READ_ONLY_MODE);
      const [inspected, staged, verified, repeated] = [
        await inspectNamingStore(f.source),
        await stageNamingStore(f.source, f.staging),
        await verifyNamingStore(f.staging),
        await stageNamingStore(f.source, f.staging),
      ];
      expect([
        inspected.blockers,
        staged.blockers,
        verified.blockers,
        repeated.blockers,
      ]).toStrictEqual([[], [], [], []]);
      expect([
        inspected.counts["N2.requestEvents"],
        inspected.counts["N2.requestEventCursors"],
        verified.counts["N2.requestEvents"],
        verified.counts["N2.requestEventCursors"],
        readVersion(f.stagedDbPath),
        NAMING_STORE_VERSION,
      ]).toStrictEqual([FIVE, FOUR, FIVE, FOUR, V6, V6]);
      expect([
        queryValues(
          f.stagedDbPath,
          "select event_id, name, payload, received_at, coalesce(consumed_at, 'NONE'), coalesce(dropped_at, 'NONE') from event order by event_id"
        ),
        queryValues(
          f.stagedDbPath,
          "select name, value from cursor order by name"
        ),
        queryValues(
          f.stagedDbPath,
          "select wait_events from assignment where id = 'asg_1'"
        ),
        await readFile(f.sourceDbPath),
      ]).toStrictEqual([
        EXPECTED_EVENTS_AFTER,
        EXPECTED_CURSORS_AFTER,
        [[WAIT_EVENTS_JSON]],
        srcBefore,
      ]);
    });
  });
});

describe("naming-store-step N2 event/cursor preflight collisions", () => {
  it("refuses mixed or colliding v5 event and cursor names before rewriting", async () => {
    await withEventFixture(
      (db: Database): void => {
        db.run(
          "insert into event (assignment_id, event_id, name, payload, received_at) values ('asg_1', 'dec_mix', 'requestForOwner.answered', '{}', ?1)",
          [AT]
        );
      },
      async (f: Fixture): Promise<void> => {
        expect(blockerCodesOf(await inspectNamingStore(f.source))).toContain(
          "mixed_event_names"
        );
        expect(
          blockerCodesOf(await stageNamingStore(f.source, f.staging))
        ).toContain("mixed_event_names");
        expect(readVersion(f.stagedDbPath)).toBe(V5);
      }
    );
    await withEventFixture(
      (db: Database): void => {
        db.run(
          "insert into cursor (name, value) values ('requestForOwner.answered', 'cur_collide')"
        );
      },
      async (f: Fixture): Promise<void> => {
        expect(blockerCodesOf(await inspectNamingStore(f.source))).toContain(
          "mixed_cursor_names"
        );
        expect(
          blockerCodesOf(await stageNamingStore(f.source, f.staging))
        ).toContain("mixed_cursor_names");
        expect(readVersion(f.stagedDbPath)).toBe(V5);
      }
    );
  });
});

describe("naming-store-step N2 event/cursor tamper and repeat parity", () => {
  it("refuses pre-stage and v6-repeat event or cursor tampering and remaining v5 names", async () => {
    await withEventFixture(undefined, async (f: Fixture): Promise<void> => {
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run(
          "update event set payload = '{\"secret\":\"changed\"}' where event_id = 'dec_2.lapsed'"
        );
      });
      const pre = await stageNamingStore(f.source, f.staging);
      expect(blockerCodesOf(pre)).toStrictEqual(["staged_source_mismatch"]);
      expect(JSON.stringify(pre)).not.toContain("changed");
      expect(readVersion(f.stagedDbPath)).toBe(V5);
    });
    await withEventFixture(undefined, async (f: Fixture): Promise<void> => {
      await stageNamingStore(f.source, f.staging);
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run(
          "update event set name = 'decision.sent_back' where event_id = 'dec_5.decision.sent_back'"
        );
        db.run(
          "update cursor set name = 'decision.lapsed' where name = 'requestForOwner.lapsed'"
        );
      });
      const ver = blockerCodesOf(await verifyNamingStore(f.staging));
      const rep = blockerCodesOf(await stageNamingStore(f.source, f.staging));
      expect(ver).toContain("v5_event_names_remaining");
      expect(ver).toContain("v5_cursor_names_remaining");
      expect(rep).toContain("v5_event_names_remaining");
      expect(rep).toContain("v5_cursor_names_remaining");
    });
    await withEventFixture(undefined, async (f: Fixture): Promise<void> => {
      await stageNamingStore(f.source, f.staging);
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run(
          "update event set consumed_at = null where event_id = 'dec_1.answered'"
        );
      });
      expect(
        blockerCodesOf(await stageNamingStore(f.source, f.staging))
      ).toStrictEqual(["parity_mismatch"]);
      runSqlOnPath(f.stagedDbPath, (db: Database): void => {
        db.run(
          "update event set consumed_at = ?1 where event_id = 'dec_1.answered'",
          [LATER]
        );
        db.run(
          "update cursor set value = 'cur_tampered' where name = 'requestForOwner.answered'"
        );
      });
      const rep = await stageNamingStore(f.source, f.staging);
      expect(blockerCodesOf(rep)).toStrictEqual(["parity_mismatch"]);
      expect(JSON.stringify(rep)).not.toContain("cur_tampered");
    });
  });
});

const downtimeAnswer = (at: string): SubmittedRequestForOwner => {
  const id = "dec_000000000099";
  return {
    ...SubmittedRequestDetails.parse({
      id,
      at,
      asker: AGENT_SERVICE_ID,
      kind: "asked",
      schemaVersion: OWNER_REQUESTS_VERSION,
      context: "Choose a time",
      title: "Visit",
      question: "When?",
      deadline: at,
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      recommended: "yes",
    }),
    state: "answered",
    answer: {
      id,
      at,
      kind: "answered",
      via: "connector",
      schemaVersion: OWNER_REQUESTS_VERSION,
      options: ["yes"],
    },
  };
};

describe("owner request polling after migration", () => {
  it("delivers an answer recorded during downtime exactly once from the migrated cursor", async (): Promise<void> => {
    const now = clock().getTime();
    const at = new Date(now - MIN).toISOString();
    const start = ownerRequestCursorOf(new Date(now - MIN - MIN));
    const card = downtimeAnswer(at);
    await withEventFixture(
      (db: Database): void => {
        db.run("update cursor set value = ? where name = 'decision.answered'", [
          start,
        ]);
      },
      async (f: Fixture): Promise<void> => {
        expect(
          (await stageNamingStore(f.source, f.staging)).blockers
        ).toStrictEqual([]);
        runSqlOnPath(f.stagedDbPath, (db: Database): void => {
          const first = pollOwnerRequests(
            OWNER_REQUEST_ANSWERED,
            readCursor(db, OWNER_REQUEST_ANSWERED),
            AGENT_SERVICE_ID,
            [card]
          );
          const again = pollOwnerRequests(
            OWNER_REQUEST_ANSWERED,
            first.cursor,
            AGENT_SERVICE_ID,
            [card]
          );
          expect([
            first.events.map((event) => event.eventId),
            again.events,
          ]).toStrictEqual([[`${card.id}.answered`], []]);
        });
      }
    );
  });
});
