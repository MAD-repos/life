import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolveNotesPath } from "./agent-service-read";
import {
  hasTable,
  isOldShape,
  STORE_VERSION,
  storeVersionOf,
} from "./agent-service-shape";

// Prior exports stored absolute paths. Only a complete internal root is portable.
const internal =
  /^(?:[A-Za-z]:)?(?:\/[^/]+)*\/state\/(?:desk|agent-service)\/agents(?:\/(?<suffix>.*))?$/u;
const internalPath = (raw: string, state: string): string => {
  const match = internal.exec(raw.replaceAll("\\", "/"));
  if (!match) {
    return raw;
  }
  const parts = match.groups?.suffix?.split("/") ?? [];
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new Error("Invalid restored service path");
  }
  return join(state, "agent-service", "agents", ...parts);
};
const validateStore = (db: Database): void => {
  if (
    storeVersionOf(db) !== STORE_VERSION ||
    isOldShape(db, true) ||
    hasTable(db, "decision_owner") ||
    hasTable(db, "spending_stop_decision") ||
    db.query("pragma integrity_check").values().flat().join() !== "ok"
  ) {
    throw new Error("Unsupported restored service store");
  }
};

// Work on copies of the agent service's store, never the live one: a restore's staged copy, before it is moved in.

/**
 * Rehomes absolute `assignment.notes_path` values in the staged agent service store for the target install root
 * (opened in rollback-journal mode so no WAL side files are created before the store is renamed in place).
 */
export function rehomeRestoredAgentServiceNotes(
  store: string,
  stateDir: string,
  agentsRepo?: string
) {
  if (!existsSync(store)) {
    return;
  }
  const db = new Database(store);
  try {
    validateStore(db);
    const rows = db
      .query<{ id: string; notes_path: string }, []>(
        "select id, notes_path from assignment"
      )
      .all();
    const update = db.prepare(
      "update assignment set notes_path = ? where id = ?"
    );
    db.transaction(() => {
      const folderUpdate = db.prepare("update agent set folder=? where id=?");
      for (const row of db
        .query<{ id: string; folder: string }, []>(
          "select id,folder from agent"
        )
        .all()) {
        const target = internalPath(row.folder, stateDir);
        if (target !== row.folder) {
          folderUpdate.run(target, row.id);
        }
      }
      for (const row of rows) {
        const rehomed = resolveNotesPath(
          internalPath(row.notes_path, stateDir),
          {
            agentsRepo,
            stateDir,
          }
        );
        if (rehomed !== row.notes_path) {
          update.run(rehomed, row.id);
        }
      }
    }).immediate();
  } finally {
    db.close();
  }
}
