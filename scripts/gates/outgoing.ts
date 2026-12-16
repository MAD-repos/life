import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gitOut } from "@life/server/src/core/git";
import policy from "../../.work-on-code.json" with { type: "json" };
import { mapPool } from "../shared/worker-pool";
import { hasPublicationProof, readCleanTree } from "./check-trees";
import { scrub } from "./scrub-check";

const ZERO = "0000000000000000000000000000000000000000";
const MAIN = "refs/heads/main";
const SHA = /^[a-f0-9]{40}$/u;
const direct = policy.directToMain.map(
  (pattern: string) => new Bun.Glob(pattern)
);
const protectedPaths = policy.strict
  .filter((pattern: string): boolean => !pattern.startsWith("!"))
  .map((pattern: string): Bun.Glob => new Bun.Glob(pattern));
const CODE = /\.(?:ts|swift|css)$/u;
const SENSITIVE =
  /\b(?:import\s+(?!SwiftUI\b|(?:\{[^}]*\}\s+from\s+)?["'](?:bun:test|\.\/[\w-]+)["'])|require\s*\(|fetch|Bun|process|globalThis|eval|Function|URLSession|FileManager|UserDefaults|Keychain|UIApplication|Task|send|writeFile|openURL)\b|https?:|@import|url\s*\(/u;
const directPath = (file: string): boolean =>
  direct.some((g: Bun.Glob) => g.match(file)) &&
  !protectedPaths.some((g: Bun.Glob): boolean => g.match(file));

const requirePublisher = (base: string, head: string): void => {
  const file = join(
    gitOut(".", ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    "life-publication.json"
  );
  if (!Bun.env.LIFE_PUSH_ATTEMPT) {
    throw new Error("Use tools/push-main.sh");
  }
  const record = JSON.parse(readFileSync(file, "utf8"));
  if (
    record.attempt !== Bun.env.LIFE_PUSH_ATTEMPT ||
    record.phase !== "publishing" ||
    record.target !== MAIN ||
    record.head !== head ||
    record.base !== base ||
    record.worktree !== process.cwd()
  ) {
    throw new Error("Use tools/push-main.sh");
  }
};

const inspect = async (commit: string, isOwner: boolean): Promise<void> => {
  const entries = gitOut(".", [
    "diff-tree",
    "--root",
    "--no-commit-id",
    "--no-renames",
    "-r",
    "-m",
    "--raw",
    "-z",
    commit,
  ]).split("\0");
  const paths = new Set<string>();
  for (let i = 0; i < entries.length - 1; i += 2) {
    const file = entries[i + 1] ?? "";
    const [oldMode, mode] = (entries[i] ?? "").slice(1).split(" ");
    if (
      isOwner &&
      !(
        directPath(file) &&
        [oldMode, mode].every(
          (value) => value === "100644" || value === "000000"
        )
      )
    ) {
      throw new Error(`Use a PR for ${file}`);
    }
    if (mode !== "000000") {
      paths.add(file);
    }
  }
  if (
    isOwner &&
    [...paths].some(
      (f) =>
        CODE.test(f) && SENSITIVE.test(gitOut(".", ["show", `${commit}:${f}`]))
    )
  ) {
    throw new Error("Possible protected effect. Use a PR.");
  }
  if (paths.size > 0) {
    await scrub(
      [...paths].map((file) => `:(literal)${file}`),
      commit
    );
  }
};

const assertProof = (base: string, head: string): void => {
  const tree = readCleanTree(".");
  const files = gitOut(".", [
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    base,
    head,
  ])
    .split("\0")
    .filter(Boolean);
  if (
    tree === null ||
    gitOut(".", ["rev-parse", "HEAD"]) !== head ||
    !hasPublicationProof(".", tree, base, files)
  ) {
    throw new Error("Missing current clean publication proof");
  }
};

const checkRef = async (line: string, mode: string): Promise<void> => {
  const [, oid, ref, from] = line.split(" ");
  if (!(oid && ref && from && SHA.test(oid) && SHA.test(from))) {
    throw new Error("Invalid push");
  }
  const isMain = ref === MAIN;
  if (isMain && (from === ZERO || oid === ZERO)) {
    throw new Error("Cannot create or delete main");
  }
  if (oid === ZERO) {
    return;
  }
  const head = gitOut(".", ["rev-parse", "--verify", `${oid}^{commit}`]);
  const base = gitOut(".", [
    "rev-parse",
    "--verify",
    from === ZERO ? "origin/main" : `${from}^{commit}`,
  ]);
  if (isMain) {
    if (mode === "hook") {
      requirePublisher(base, head);
    }
    if (mode === "hook" || mode === "--direct") {
      gitOut(".", ["merge-base", "--is-ancestor", base, head]);
    }
    if (mode === "--proof" || mode === "hook") {
      const proofBase =
        mode === "--proof" ? gitOut(".", ["merge-base", base, head]) : base;
      assertProof(proofBase, head);
    }
  }
  if (mode === "--proof") {
    return;
  }
  const commits = gitOut(".", ["rev-list", head, `^${base}`])
    .split("\n")
    .filter(Boolean);
  await mapPool(commits, 1, (commit) =>
    inspect(commit, isMain && mode !== "--pr")
  );
};

if (import.meta.main) {
  const [mode = "hook", ...rest] = Bun.argv.slice(2);
  if (
    rest.length > 0 ||
    !["hook", "--direct", "--pr", "--proof"].includes(mode)
  ) {
    throw new Error("Unknown publication mode");
  }
  const lines = (await Bun.stdin.text()).trim().split("\n").filter(Boolean);
  await mapPool(lines, 1, (line) => checkRef(line, mode));
}

export { directPath };
