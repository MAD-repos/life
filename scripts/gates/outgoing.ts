import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { gitOut } from "@life/server/src/core/git";
import policy from "../../.work-on-code.json" with { type: "json" };
import { execSyncResult } from "../shared/script-cli";
import { mapPool } from "../shared/worker-pool";
import { readChangedPaths } from "./check-scope";
import { hasPublicationProof, readCleanTree } from "./check-trees";
import { scrub } from "./scrub-check";

const ZERO = "0000000000000000000000000000000000000000";
const MAIN = "refs/heads/main";
const PRODUCTION = "refs/heads/production";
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

type PublisherRecord = Record<string, unknown>;
const readRecord = (file: string): PublisherRecord => {
  const record: PublisherRecord = JSON.parse(readFileSync(file, "utf8"));
  return record;
};
const commonFile = (name: string): string =>
  join(
    gitOut(".", ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    name
  );

/** The publisher's record for this exact write. Each write to main or dev needs its own matching record. */
const requirePublisher = (
  ref: string,
  base: string,
  head: string
): PublisherRecord => {
  const usage =
    ref === MAIN
      ? "Use tools/merge-pr.sh or tools/push-main.sh"
      : "Production moves only by the promoter (tools/promote.sh) or an emergency PR";
  const name =
    ref === MAIN ? "life-publication.json" : "life-publication-production.json";
  if (!Bun.env.LIFE_PUSH_ATTEMPT) {
    throw new Error(usage);
  }
  const record = readRecord(commonFile(name));
  if (
    record.attempt !== Bun.env.LIFE_PUSH_ATTEMPT ||
    record.phase !== "publishing" ||
    record.target !== ref ||
    record.head !== head ||
    record.base !== base ||
    record.worktree !== process.cwd() ||
    (ref === PRODUCTION && record.kind !== "promotion")
  ) {
    throw new Error(usage);
  }
  return record;
};

/** A promotion admits its whole range on the promoter's verified evidence for exactly this candidate. */
const isVerifiedPromotion = (
  record: PublisherRecord,
  base: string,
  head: string
): boolean => {
  if (record.kind !== "promotion" || typeof record.evidence !== "string") {
    return false;
  }
  // Only the promoter's own record counts, as in publication.py.
  if (
    resolve(dirname(record.evidence)) !== resolve(commonFile("life-promotion"))
  ) {
    return false;
  }
  const evidence = readRecord(record.evidence);
  return (
    evidence.verdict === "green" &&
    evidence.candidate === head &&
    evidence.base === base &&
    evidence.run === record.run &&
    // The hosted run is read back from GitHub, never taken from the evidence file's word.
    execSyncResult(
      [
        "bun",
        "scripts/doors/promotion-run.ts",
        "verify",
        String(evidence.run),
        head,
        String(evidence.branch),
      ],
      { cwd: join(import.meta.dir, "../..") }
    ).code === 0
  );
};

/** A fold is a two-parent merge of the recorded production into the old main, with Git's own merged tree. */
const assertProductionFold = (
  record: PublisherRecord,
  base: string,
  head: string
): void => {
  const production = String(record.production);
  const parents = gitOut(".", ["rev-list", "--parents", "-n", "1", head])
    .trim()
    .split(" ")
    .slice(1);
  const merged = gitOut(".", ["merge-tree", "--write-tree", base, production])
    .split("\n")[0]
    ?.trim();
  if (
    parents.join(" ") !== `${base} ${production}` ||
    gitOut(".", ["rev-parse", `${head}^{tree}`]).trim() !== merged
  ) {
    throw new Error("A fold must merge production into main unchanged");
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
  const files = readChangedPaths(".", base, head);
  if (
    tree === null ||
    gitOut(".", ["rev-parse", "HEAD"]) !== head ||
    !hasPublicationProof(".", tree, base, files)
  ) {
    throw new Error("Missing current clean publication proof");
  }
};

/** Production's hook write: a one-time seed at main, or a verified promotion. Returns whether the range is admitted. */
const isProductionWriteAdmitted = (w: {
  base: string;
  from: string;
  head: string;
  mode: string;
  ref: string;
}): boolean => {
  if (!(w.ref === PRODUCTION && w.mode === "hook")) {
    return false;
  }
  if (w.from === ZERO) {
    // Seeding production happens once, at main as checked by today's door.
    if (w.head !== gitOut(".", ["rev-parse", "origin/main"]).trim()) {
      throw new Error("Seed production at main");
    }
  } else if (
    !isVerifiedPromotion(
      requirePublisher(w.ref, w.base, w.head),
      w.base,
      w.head
    )
  ) {
    throw new Error("Production needs the promoter's verified evidence");
  }
  gitOut(".", ["merge-base", "--is-ancestor", w.base, w.head]);
  return true;
};

/** Main's write: the publisher's record, ancestry and proof; a fold is admitted by its shape. */
const isMainWriteAdmitted = (
  mode: string,
  base: string,
  head: string
): boolean => {
  let isAdmittedRange = false;
  if (mode === "hook") {
    const record = requirePublisher(MAIN, base, head);
    if (record.kind === "sync") {
      assertProductionFold(record, base, head);
      isAdmittedRange = true;
    }
  }
  if (mode === "hook" || mode === "--direct") {
    gitOut(".", ["merge-base", "--is-ancestor", base, head]);
  }
  if ((mode === "--proof" || mode === "hook") && !isAdmittedRange) {
    assertProof(base, head);
  }
  return isAdmittedRange;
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
  if (ref === PRODUCTION && oid === ZERO) {
    throw new Error("Cannot delete production");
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
  // A promotion's code range is admitted by its evidence and a fold by its shape, never by the direct-push path list.
  const isAdmittedRange = isMain
    ? isMainWriteAdmitted(mode, base, head)
    : isProductionWriteAdmitted({ base, from, head, mode, ref });
  if (mode === "--proof") {
    return;
  }
  const commits = gitOut(".", ["rev-list", head, `^${base}`])
    .split("\n")
    .filter(Boolean);
  // Privacy inspection covers every commit of every write.
  await mapPool(commits, 1, (commit) =>
    inspect(commit, isMain && mode !== "--pr" && !isAdmittedRange)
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
