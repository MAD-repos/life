// Plans which hosted CI check groups must run for an event, diff, and proof-cache hits.
// Single source of truth: delegates all path/scope rules to check-scope.ts, hosted-digest.ts and swift-check-steps.ts.
import { appendFile } from "node:fs/promises";
import { git } from "@life/server/src/core/git";
import { parseScriptArgs } from "../shared/script-cli";
import {
  isDesignFile,
  isNonProductionOnly,
  isSwiftFile,
  NON_IMPORT_EDGES,
  scopeOf,
} from "./check-scope";
import { doesAffectHostedGroup, readHostedGroupDigests } from "./hosted-digest";
import { swiftGateStepsOf } from "./swift-check-steps";

type HostedGroup = "apple" | "application" | "static" | "voice";

interface HostedMatrixEntry {
  digest?: string;
  group: HostedGroup;
  label: string;
  runner: "ubuntu-24.04" | "xcode-27";
}

interface HostedPlanInput {
  changedFiles?: string[];
  digests?: Partial<Record<HostedGroup, string>>;
  dispatchGroup?: string;
  eventName: string;
  skipGroups?: readonly string[];
}

const ALL_HOSTED_MATRIX: readonly HostedMatrixEntry[] = [
  {
    group: "static",
    label: "Static checks (Linux)",
    runner: "ubuntu-24.04",
  },
  {
    group: "voice",
    label: "Voice tests (Linux)",
    runner: "ubuntu-24.04",
  },
  {
    group: "application",
    label: "Server & script tests (Linux)",
    runner: "ubuntu-24.04",
  },
  {
    group: "apple",
    label: "iOS & macOS Swift checks (macOS)",
    runner: "xcode-27",
  },
];

const NON_PROD_APP_PATTERN =
  /^(?:scripts\/|tools\/|\.githooks\/|apps\/design\/|AGENTS\.md$|CONTRIBUTING\.md$|docs\/(?:operations|builders|architecture)\.md$)/u;

const hasNonProdApplicationTests = (files: string[]): boolean =>
  files.some(
    (file: string): boolean =>
      isDesignFile(file) ||
      NON_PROD_APP_PATTERN.test(file) ||
      Boolean(NON_IMPORT_EDGES[file])
  );

const withDigests = (
  entries: readonly HostedMatrixEntry[],
  digests?: Partial<Record<HostedGroup, string>>
): HostedMatrixEntry[] =>
  entries.map((entry: HostedMatrixEntry): HostedMatrixEntry => {
    const digest = digests?.[entry.group];
    return digest ? { ...entry, digest } : { ...entry };
  });

const planPullRequestMatrix = (
  files: string[],
  skipSet: ReadonlySet<string>
): HostedMatrixEntry[] => {
  const scope = scopeOf(files);
  if (!scope) {
    return ALL_HOSTED_MATRIX.filter(
      (entry: HostedMatrixEntry): boolean =>
        entry.group === "static" || !skipSet.has(entry.group)
    );
  }
  const isNonProd = isNonProductionOnly(files);
  const shouldRunVoice =
    scope.voice ||
    files.some(
      (file: string): boolean =>
        file.startsWith("apps/voice-server/") ||
        file.startsWith("packages/voice-db/")
    );
  const shouldRunApple =
    files.some((file: string): boolean => isSwiftFile(file)) ||
    Object.keys(swiftGateStepsOf(files, false, "darwin")).length > 0;
  const shouldRunApplication = isNonProd
    ? hasNonProdApplicationTests(files)
    : files.some((file: string): boolean =>
        doesAffectHostedGroup("application", file)
      );

  const needed = new Set<HostedGroup>(["static"]);
  if (shouldRunVoice && !skipSet.has("voice")) {
    needed.add("voice");
  }
  if (shouldRunApplication && !skipSet.has("application")) {
    needed.add("application");
  }
  if (shouldRunApple && !skipSet.has("apple")) {
    needed.add("apple");
  }
  return ALL_HOSTED_MATRIX.filter((entry: HostedMatrixEntry): boolean =>
    needed.has(entry.group)
  );
};

/** Selects the hosted matrix entries required for a workflow event, diff, and proof-cache hits. */
const planHostedMatrix = ({
  changedFiles,
  digests,
  dispatchGroup,
  eventName,
  skipGroups = [],
}: HostedPlanInput): HostedMatrixEntry[] => {
  if (eventName === "workflow_dispatch") {
    const requested = dispatchGroup?.trim() || "all";
    if (requested === "all") {
      return withDigests(ALL_HOSTED_MATRIX, digests);
    }
    const matched = ALL_HOSTED_MATRIX.filter(
      (entry: HostedMatrixEntry): boolean => entry.group === requested
    );
    if (matched.length === 0) {
      throw new Error(`Unknown dispatch group: ${requested}`);
    }
    return withDigests(matched, digests);
  }

  if (eventName !== "pull_request" || changedFiles === undefined) {
    return withDigests(ALL_HOSTED_MATRIX, digests);
  }

  const files = changedFiles.filter(Boolean);
  if (files.length === 0) {
    return withDigests(ALL_HOSTED_MATRIX, digests);
  }

  const skipSet = new Set(skipGroups.filter(Boolean));
  return withDigests(planPullRequestMatrix(files, skipSet), digests);
};

const readPrChangedFiles = (
  base: string,
  head: string
): string[] | undefined => {
  if (!(base && head)) {
    return undefined;
  }
  const diff = git(".", ["diff", "--name-only", `${base}...${head}`]);
  if (diff.exitCode !== 0) {
    return undefined;
  }
  return diff.stdout
    .toString()
    .split("\n")
    .map((line: string): string => line.trim())
    .filter(Boolean);
};

const BASE_PREFIX_LENGTH = 8;

const writeDigestOutputs = async (
  outputPath: string,
  eventName: string,
  base: string,
  digests: Record<HostedGroup, string> | undefined
): Promise<void> => {
  const scopeKey =
    eventName === "pull_request" && base
      ? `pr-${base.slice(0, BASE_PREFIX_LENGTH)}`
      : "full";
  const lines = [
    `scope_key=${scopeKey}`,
    `voice_digest=${digests?.voice ?? ""}`,
    `application_digest=${digests?.application ?? ""}`,
    `apple_digest=${digests?.apple ?? ""}`,
  ];
  await appendFile(outputPath, `${lines.join("\n")}\n`);
};

const runCli = async (): Promise<void> => {
  const { values } = parseScriptArgs({
    options: {
      base: { type: "string" },
      event: { type: "string" },
      "github-output": { type: "string" },
      group: { type: "string" },
      head: { type: "string" },
      mode: { type: "string" },
      "skip-groups": { type: "string" },
    },
    usage:
      "Usage: bun scripts/gates/hosted-plan.ts --event <name> [--mode digests|matrix] [--group <group>] [--base <sha>] [--head <sha>] [--skip-groups <csv>] [--github-output <path>]",
  });
  const eventName = values.event?.trim() ?? "";
  if (!eventName) {
    throw new Error("Missing required --event");
  }
  const base = values.base?.trim() ?? "";
  const head = values.head?.trim() || "HEAD";
  const outputPath = values["github-output"]?.trim() ?? "";
  const digests = readHostedGroupDigests(".", head);

  if (values.mode?.trim() === "digests") {
    if (outputPath) {
      await writeDigestOutputs(outputPath, eventName, base, digests);
    }
    return;
  }

  const changedFiles =
    eventName === "pull_request" ? readPrChangedFiles(base, head) : undefined;
  const skipGroups = (values["skip-groups"] ?? "")
    .split(",")
    .map((item: string): string => item.trim())
    .filter(Boolean);
  const matrix = planHostedMatrix({
    changedFiles,
    digests,
    dispatchGroup: values.group,
    eventName,
    skipGroups,
  });
  if (outputPath) {
    await appendFile(
      outputPath,
      `matrix=${JSON.stringify(matrix)}\nhas_jobs=${matrix.length > 0 ? "true" : "false"}\n`
    );
  }
  const reusedNote =
    skipGroups.length > 0 ? ` (reused: ${skipGroups.join(", ")})` : "";
  process.stdout.write(
    `Planned hosted groups (${eventName}): ${matrix.map((entry) => entry.group).join(", ")}${reusedNote}\n`
  );
};

if (import.meta.main) {
  await runCli();
}

export type { HostedGroup, HostedMatrixEntry, HostedPlanInput };
export { ALL_HOSTED_MATRIX, planHostedMatrix };
