import { readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { writeWhole } from "../../core/files";
import { destination, readEntryStat, service } from "./migration-snapshot";

const readSingle = async (path: string): Promise<string> => {
  const stat = await readEntryStat(path);
  if (!stat?.isFile() || stat.nlink !== 1 || (await realpath(path)) !== path) {
    throw new Error("Unsafe worktree registration");
  }
  return await readFile(path, "utf8");
};
const registration = async (file: string): Promise<string> => {
  const line = await readSingle(file);
  const admin = line.slice("gitdir: ".length).trimEnd();
  const parent = dirname(admin);
  if (
    line !== `gitdir: ${admin}\n` ||
    !isAbsolute(admin) ||
    basename(parent) !== "worktrees" ||
    basename(dirname(parent)) !== ".git" ||
    (await readSingle(join(admin, "commondir"))) !== "../..\n"
  ) {
    throw new Error("Invalid worktree registration");
  }
  return join(admin, "gitdir");
};
const point = async (
  root: string,
  copy: string,
  name: string,
  phase: "check" | "install" | "restore"
): Promise<void> => {
  const suffix = join("worktrees", name, ".git");
  const file = join(copy, service, suffix);
  if (!(await readEntryStat(file))) {
    return;
  }
  await updateRegistration(await registration(file), root, suffix, phase);
};
const updateRegistration = async (
  reverse: string,
  root: string,
  suffix: string,
  phase: "check" | "install" | "restore"
): Promise<void> => {
  const prior = `${join(root, service, suffix)}\n`;
  const next = `${join(root, destination, suffix)}\n`;
  const current = await readSingle(reverse);
  if (current !== prior && (phase === "check" || current !== next)) {
    throw new Error("Worktree moved outside migration");
  }
  if (phase !== "check" && current !== (phase === "restore" ? prior : next)) {
    writeWhole(reverse, phase === "restore" ? prior : next);
  }
};
// Only a two-way Git registration may change. Never run a command from a worktree.
export const pointWorktrees = async (
  root: string,
  copy: string,
  phase: "check" | "install" | "restore"
): Promise<void> => {
  const dir = join(copy, service, "worktrees");
  if (!(await readEntryStat(dir))?.isDirectory()) {
    return;
  }
  const names = await readdir(dir);
  const results = await Promise.allSettled(
    names.map((name) => point(root, copy, name, phase))
  );
  if (results.some((result) => result.status === "rejected")) {
    throw new Error("Unverified worktree link");
  }
};
