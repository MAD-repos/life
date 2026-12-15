import {
  appendFile,
  lstat,
  mkdir,
  realpath,
  rename,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { iso, realTime, SECOND } from "@life/server/src/core/clock";
import { exec } from "@life/server/src/core/proc";
import { readCleanTree } from "./check-trees";

const GATE_LABEL = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const GIT_TREE = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const OWNER_PERMISSIONS = 0o1000;
const PRIVATE_DIR = 0o700;
const PRIVATE_FILE = 0o600;

const isReady = async (dir: string): Promise<boolean> => {
  const stat = await lstat(dir);
  return (
    stat.isDirectory() &&
    stat.uid === process.getuid?.() &&
    stat.mode % OWNER_PERMISSIONS === PRIVATE_DIR &&
    (await realpath(dir)) === dir
  );
};

const publish = async (
  dir: string,
  id: string,
  data: string
): Promise<void> => {
  const temp = join(dir, `${id}.tmp`);
  await writeFile(temp, data, { flag: "wx", mode: PRIVATE_FILE });
  await rename(temp, join(dir, `${id}.json`));
};

// The optional tracker provisions this private directory. No subprocess, command
// output, user paths or credentials cross the check boundary.
const recordGate = async (
  timing: { at: string; name: string; code: number; seconds: number },
  readTree: () => string | null
): Promise<void> => {
  const dir = join(homedir(), ".local/share/agent-config/tracking/outbox/life");
  const gate = timing.name.replaceAll(" ", "-");
  try {
    if (!(GATE_LABEL.test(gate) && (await isReady(dir)))) {
      return;
    }
    const id = crypto.randomUUID();
    const tree = readTree();
    const entry = {
      at: timing.at,
      code: timing.code,
      id,
      phases: { [gate]: timing.seconds },
      repo: "eric-edouard/life",
      revision: tree !== null && GIT_TREE.test(tree) ? tree : "dirty",
      source: "gate",
    };
    await publish(dir, id, JSON.stringify(entry));
  } catch {
    // Tracking availability cannot change a check's result.
  }
};

type CheckStage = "non-production" | "preflight" | "wave";

type OutcomeTarget =
  | (() => string | null)
  | { readTree?: () => string | null; stage?: CheckStage };

const resolveOutcomeTarget = (
  target: OutcomeTarget | undefined,
  defaultStage: CheckStage
): { readTree: () => string | null; stage: CheckStage } => {
  if (typeof target === "function") {
    return { readTree: target, stage: defaultStage };
  }
  return {
    readTree: target?.readTree ?? ((): string | null => readCleanTree(".")),
    stage: target?.stage ?? defaultStage,
  };
};

export const recordStepOutcome = async (
  name: string,
  code: number,
  startedAt: number,
  target?: OutcomeTarget
): Promise<void> => {
  const { readTree, stage } = resolveOutcomeTarget(target, "wave");
  const timing = {
    at: iso(realTime()),
    code,
    name,
    seconds: Number(((performance.now() - startedAt) / SECOND).toFixed(1)),
    stage,
  };
  try {
    await mkdir("derived/check", { recursive: true });
    await appendFile(
      "derived/check/timings.jsonl",
      `${JSON.stringify(timing)}\n`
    );
  } catch {
    // A timing write cannot change a step's outcome.
  }
  await recordGate(timing, readTree);
};

export const execAndRecord = async (
  name: string,
  cmd: string[],
  options: Parameters<typeof exec>[1] = {},
  target?: OutcomeTarget
): Promise<Awaited<ReturnType<typeof exec>>> => {
  const resolved = resolveOutcomeTarget(target, "preflight");
  const startedAt = performance.now();
  const res = await exec(cmd, options);
  await recordStepOutcome(name, res.code, startedAt, resolved);
  return res;
};

export type { CheckStage };
