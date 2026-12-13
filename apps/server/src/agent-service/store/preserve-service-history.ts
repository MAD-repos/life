import { Database } from "bun:sqlite";
import { basename, join } from "node:path";
import {
  STORE_VERSION,
  storeVersionOf,
} from "../../agent-service-reads/agent-service-shape";
import type { RequestAssignmentLookup } from "../../agent-service-reads/owner-request-assignment-reads";
import { readLinesReverse } from "../../core/file-lines";
import type {
  MigrationReport,
  MigrationRoots,
} from "../../core/final-migration-contract";
import {
  OWNER_REQUESTS_VERSION,
  Stored,
} from "../../memory/owner-requests/submitted-request-events";
import { OWNER_REQUESTS } from "../../memory/store/memory-paths";
import { AGENT_SERVICE_DIR } from "./naming-store-parity";
import { verifyNamingStore } from "./naming-store-step";
import {
  applyStoreStep,
  HISTORY_SQL,
  NAMING_STORE_VERSION,
} from "./store-step";

type HistoricalRequest = RequestAssignmentLookup & { at?: string };

const preserveOwners = (
  db: Database,
  requests: Iterable<HistoricalRequest>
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
  // Preserve the historical reader's first assignment only when it was uniquely open at the ask.
  const atAsk = db.query<{ id: string }, [string, string]>(
    "select id from assignment where agent_id = ?1 and julianday(opened_at) <= julianday(?2) and (closed_at is null or julianday(closed_at) >= julianday(?2)) limit 2"
  );
  const exists = db.query(
    "select 1 from assignment where id = ? and agent_id = ?"
  );
  const preserve = (request: HistoricalRequest): void => {
    if (request.agent === undefined || stored.get(request.id)) {
      return;
    }
    const rows =
      request.assignment === undefined
        ? candidates.all(request.agent)
        : [{ id: request.assignment }];
    const [first] = rows;
    const active =
      rows.length > 1 && request.at !== undefined
        ? atAsk.all(request.agent, request.at)
        : [];
    const isAmbiguous =
      rows.length > 1 && (active.length !== 1 || active[0]?.id !== first?.id);
    if (isAmbiguous || (first && !exists.get(first.id, request.agent))) {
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
  requests: Iterable<HistoricalRequest>
): void => {
  const version = storeVersionOf(db);
  if (version === STORE_VERSION) {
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
    STORE_VERSION,
    { isRequired: true }
  );
};

const readOwners = function* readOwners(
  roots: MigrationRoots
): Generator<HistoricalRequest> {
  const path = join(roots.ownerData, "memory", basename(OWNER_REQUESTS));
  const lines = readLinesReverse(path, undefined, { withTail: true });
  for (const line of lines) {
    const row =
      line.trim().length === 0 ? undefined : Stored.parse(JSON.parse(line));
    if (
      row?.schemaVersion === OWNER_REQUESTS_VERSION &&
      row.kind === "asked" &&
      row.agent !== undefined &&
      row.agent !== ""
    ) {
      yield {
        agent: row.agent,
        at: row.at,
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
