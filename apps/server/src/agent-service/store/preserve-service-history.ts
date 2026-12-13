import { Database } from "bun:sqlite";
import { join } from "node:path";
import { storeVersionOf } from "../../agent-service-reads/agent-service-shape";
import type { RequestAssignmentLookup } from "../../agent-service-reads/owner-request-assignment-reads";
import { readLinesReverse } from "../../core/file-lines";
import type {
  MigrationReport,
  MigrationRoots,
} from "../../core/final-migration-contract";
import {
  DECISIONS_VERSION,
  Stored,
} from "../../memory/owner-requests/submitted-request-events";
import { AGENT_SERVICE_DIR } from "./naming-store-parity";
import { verifyNamingStore } from "./naming-store-step";
import {
  applyStoreStep,
  HISTORY_SQL,
  NAMING_STORE_VERSION,
} from "./store-step";

const HISTORY_VERSION: number = NAMING_STORE_VERSION + 1;

const preserveOwners = (
  db: Database,
  requests: Iterable<RequestAssignmentLookup>
): void => {
  const pin = db.query(
    "insert into request_owner (request_id,assignment_id) values (?,?)"
  );
  const stored = db.query<{ id: string }, [string]>(
    "select assignment_id as id from request_owner where request_id = ?"
  );
  const candidates = db.query<{ id: string }, [string]>(
    "select id from assignment where agent_id = ? order by opened_at,rowid limit 2"
  );
  const exists = db.query("select 1 from assignment where id = ?");
  const preserve = (request: RequestAssignmentLookup): void => {
    if (request.agent === undefined || stored.get(request.id)) {
      return;
    }
    const rows =
      request.assignment === undefined
        ? candidates.all(request.agent)
        : [{ id: request.assignment }];
    const [first] = rows;
    if (rows.length > 1 || (first && !exists.get(first.id))) {
      throw new Error("Unresolved request assignment");
    }
    if (first) {
      pin.run(request.id, first.id);
    }
  };
  for (const request of requests) {
    preserve(request);
  }
};

const preserveServiceHistory = (
  db: Database,
  requests: Iterable<RequestAssignmentLookup>
): void => {
  const version = storeVersionOf(db);
  if (version === HISTORY_VERSION) {
    return;
  }
  if (version !== NAMING_STORE_VERSION) {
    throw new Error("Service history requires a named store");
  }
  applyStoreStep(
    db,
    {
      id: "preserve-service-history",
      isBefore: (store: Database): boolean =>
        storeVersionOf(store) === NAMING_STORE_VERSION,
      change: (store: Database): void => {
        preserveOwners(store, requests);
        store.run(HISTORY_SQL);
      },
    },
    HISTORY_VERSION,
    { isRequired: true }
  );
};

const readOwners = function* readOwners(
  roots: MigrationRoots
): Generator<RequestAssignmentLookup> {
  const path = join(roots.ownerData, "memory", "requests-for-owner.jsonl");
  const lines = readLinesReverse(path, undefined, { withTail: true });
  for (const line of lines) {
    const row =
      line.trim().length === 0 ? undefined : Stored.parse(JSON.parse(line));
    if (
      row?.schemaVersion === DECISIONS_VERSION &&
      row.kind === "asked" &&
      row.agent
    ) {
      yield {
        agent: row.agent,
        id: row.id,
        ...(row.assignment === undefined ? {} : { assignment: row.assignment }),
      };
    }
  }
};

// Invoked only after N1-N4 parity on the private scratch roots. No startup or live-store registration.
const stageServiceHistory = async (
  roots: MigrationRoots
): Promise<MigrationReport> => {
  const verified = await verifyNamingStore(roots);
  if (verified.blockers.length > 0 || verified.counts["N2.stores"] !== 1) {
    return verified;
  }
  const path = join(roots.state, AGENT_SERVICE_DIR, "agent-service.sqlite");
  using db = new Database(path, {
    strict: true,
    readwrite: true,
    create: false,
  });
  preserveServiceHistory(db, readOwners(roots));
  return { blockers: [], counts: { "b3.stores": 1, "b4.stores": 1 } };
};

export { preserveServiceHistory, stageServiceHistory };
