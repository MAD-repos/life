import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { clock } from "../../core/clock";
import { writeWhole } from "../../core/files";
import { LIFE_STATE_DIR } from "../../core/paths";
import { notDone } from "../../core/refused";
import { commitMemory } from "../store/commit-memory";
import { locked } from "../store/memory-lock";
import type { Effect } from "./instructions";
import { EFFECTS, INSTRUCTIONS, OwnerInstruction } from "./instructions";

// One-time conversion of `memory/instructions.jsonl` from v1 (a scope key, one effect of a long list) to v2 (scope in
// words, a code effect only for what code enforces). His yes of 17 Dec 2026, with a backup kept. Run once on his data
// by `bun life instructions convert-v2` from the live checkout, then this file and its command are deleted.
// Same line count and order, ids, `at`, `said`, `replaces`, `until` and `via` as they were; a v2 line stays as is.

/** v1's effects that are now words a model follows: what each meant, said before the line's own text. */
const NOW_WORDS: Record<string, string> = {
  catch: "Always catch this topic.",
  handle: "Handle it.",
  intention: "Something to do:",
  out: "Stop handling these matters: stay out of them.",
  prepare: "Prepare it and let me decide.",
  style: "How to talk:",
  suppress: "Stop tracking this topic.",
  tell: "Just tell me; don't act or draft.",
  "what-to-ask": "Stop tracking this topic.",
};

const isCodeEffect = (e: string): e is Effect =>
  (EFFECTS as readonly string[]).includes(e);

/** A v1 line as stored. */
interface LineV1 {
  alert?: unknown;
  at: string;
  effect?: string;
  id: string;
  replaces?: string;
  said: string;
  schemaVersion: 1;
  scope: string;
  text: string;
  until?: string;
  via?: "tap";
}

/** One v1 line as v2: a code effect keeps its subject key as `about`; any other effect becomes words in `text`. */
export const convertedLineOf = (v1: LineV1): OwnerInstruction => {
  const { alert, effect, schemaVersion: _, scope, text, ...kept } = v1;
  const words = effect !== undefined && !isCodeEffect(effect);
  if (words && NOW_WORDS[effect] === undefined) {
    throw new Error(`${v1.id}: unknown effect ${effect}`);
  }
  return OwnerInstruction.parse({
    ...kept,
    ...(effect !== undefined && isCodeEffect(effect)
      ? {
          effect: {
            about: scope,
            kind: effect,
            ...(alert === undefined ? {} : { spec: alert }),
          },
        }
      : {}),
    schemaVersion: 2,
    scope: scope === "all" ? "everything" : scope,
    text: words ? `${NOW_WORDS[effect]} ${text}` : text,
  });
};

/** The whole file as v2, line for line; throws on any line it can't read, so nothing is written. */
export const convertedFileOf = (text: string) => {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  let changed = 0;
  const out = lines.map((raw, n) => {
    const line = JSON.parse(raw) as { schemaVersion?: number };
    if (line.schemaVersion === 2) {
      return JSON.stringify(OwnerInstruction.parse(line));
    }
    if (line.schemaVersion !== 1) {
      throw new Error(`line ${n + 1}: schemaVersion ${line.schemaVersion}`);
    }
    changed += 1;
    return JSON.stringify(convertedLineOf(line as LineV1));
  });
  return {
    changed,
    lines: out.length,
    text: out.map((l) => `${l}\n`).join(""),
  };
};

/**
 * Converts the file under the memory lock: a backup first (`<state>/instructions-v1-backup/<stamp>.jsonl`), then the
 * whole file at once, then one commit in the data repo. `dryRun` reads and converts, writing nothing.
 */
export const convertInstructionsToV2 = async (
  o: {
    backupDir?: string;
    commit?: boolean;
    dryRun?: boolean;
    file?: string;
    now?: Date;
  } = {}
) => {
  const file = o.file ?? INSTRUCTIONS;
  const run = async () => {
    const before = await readFile(file, "utf8").catch(() => null);
    if (before === null) {
      return { changed: 0, lines: 0, note: "no instructions file" };
    }
    const converted = convertedFileOf(before);
    if (o.dryRun || converted.changed === 0) {
      return {
        changed: converted.changed,
        dryRun: o.dryRun === true,
        lines: converted.lines,
      };
    }
    const dir = o.backupDir ?? join(LIFE_STATE_DIR, "instructions-v1-backup");
    await mkdir(dir, { recursive: true });
    const stamp = (o.now ?? clock()).toISOString().replaceAll(":", "-");
    const backup = join(dir, `${stamp}.jsonl`);
    await copyFile(file, backup);
    writeWhole(file, converted.text);
    if (o.commit !== false) {
      await commitMemory(
        [relative(dirname(dirname(file)), file)],
        "Convert his instructions to v2 (his yes of 17 Dec 2026)",
        dirname(dirname(file))
      );
    }
    return { backup, changed: converted.changed, lines: converted.lines };
  };
  const result = await locked(run);
  if (result === null) {
    throw notDone("another run holds the memory lock; try again once it ends.");
  }
  return result;
};
