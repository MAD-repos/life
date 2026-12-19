import { readFileSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { clock } from "../../core/clock";
import { writeWhole } from "../../core/files";
import { LIFE_STATE_DIR } from "../../core/paths";
import { isAppState, isOwnLife } from "../../core/platform";
import { commitMemory } from "../store/commit-memory";
import { locked } from "../store/memory-lock";
import { inOwnerRequestsTurn } from "./owner-requests-lock";
import {
  OWNER_REQUESTS,
  SubmittedRequestEvent,
} from "./submitted-request-events";

// One-time conversion of `requests-for-owner.jsonl` to the current schema alone (his yes of 19 Dec 2026: "nuke
// outdated and migrate real ones"). Drops the old inbox's lines (schemaVersion 1 and 2, skipped by every read since
// 18 Nov 2026) and gives a `send-failed` line from before 9 Dec 2026 the cursor fields it lacks (`wrote.id: null`,
// `wrote.sameSecond: []`, what its read already assumed). A backup first. Run once from the live checkout
// (`bun life memory convert-owner-requests`), then this file, its command and the readers' fallbacks are deleted.

type Line = Record<string, unknown> & {
  kind?: string;
  schemaVersion?: number;
  wrote?: Record<string, unknown>;
};

/** One current line as the current schema will require it: an old `send-failed`'s `wrote` with its cursor fields. */
const currentLineOf = (l: Line): Line =>
  l.kind === "send-failed" &&
  l.wrote &&
  !("id" in l.wrote && "sameSecond" in l.wrote)
    ? {
        ...l,
        wrote: { id: null, sameSecond: [], ...l.wrote },
      }
    : l;

/** The whole file converted: old lines dropped, current ones kept in order; throws on a line it can't read, so nothing is written. */
export const convertedOwnerRequestsOf = (text: string) => {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  let dropped = 0;
  let filled = 0;
  const out: string[] = [];
  for (const [n, raw] of lines.entries()) {
    const line = JSON.parse(raw) as Line;
    if (line.schemaVersion === 1 || line.schemaVersion === 2) {
      dropped += 1;
      continue;
    }
    const now = currentLineOf(line);
    if (now !== line) {
      filled += 1;
    }
    const parsed = SubmittedRequestEvent.safeParse(now);
    if (!parsed.success) {
      throw new Error(`line ${n + 1}: ${parsed.error.message}`);
    }
    out.push(now === line ? raw : JSON.stringify(now));
  }
  return {
    dropped,
    filled,
    kept: out.length,
    text: out.map((l) => `${l}\n`).join(""),
  };
};

/**
 * Converts the file under the memory lock and the cards' own turn (`inOwnerRequestsTurn`): a backup first
 * (`<state>/requests-for-owner-backup/<stamp>.jsonl`), then the whole file at once, then one commit in the data repo.
 * `dryRun` converts and writes nothing. Null, the file untouched, while another run holds the memory lock.
 */
export const convertOwnerRequests = async (
  o: {
    backupDir?: string;
    commit?: boolean;
    dryRun?: boolean;
    file?: string;
    now?: Date;
  } = {}
) => {
  const file = o.file ?? OWNER_REQUESTS;
  // His own cards' writers take the app's lock: a checkout's own state folder would hold a lock nobody else takes.
  if (o.file === undefined && isOwnLife() && !isAppState(LIFE_STATE_DIR)) {
    throw new Error(
      "run it with LIFE_STATE_DIR set to Life.app's state folder, so the app's card writers wait for it"
    );
  }
  return await locked(() =>
    inOwnerRequestsTurn(async () => {
      const before = await readFile(file, "utf8").catch(() => null);
      if (before === null) {
        return { dropped: 0, filled: 0, kept: 0, note: "no requests file" };
      }
      const { text, ...counts } = convertedOwnerRequestsOf(before);
      if (o.dryRun || (counts.dropped === 0 && counts.filled === 0)) {
        return { ...counts, dryRun: o.dryRun === true };
      }
      const dir =
        o.backupDir ?? join(LIFE_STATE_DIR, "requests-for-owner-backup");
      await mkdir(dir, { recursive: true });
      const stamp = (o.now ?? clock()).toISOString().replaceAll(":", "-");
      const backup = join(dir, `${stamp}.jsonl`);
      await copyFile(file, backup);
      // A writer outside the turn appended meanwhile: write nothing, run again.
      if (readFileSync(file, "utf8") !== before) {
        throw new Error("the requests file changed meanwhile; run it again");
      }
      writeWhole(file, text);
      if (o.commit !== false) {
        const root = dirname(dirname(file));
        await commitMemory(
          [relative(root, file)],
          "Convert the requests for him to the current schema (his yes of 19 Dec 2026)",
          root
        );
      }
      return { ...counts, backup };
    })
  );
};
