// Plans which hosted CI check groups must run for an event and diff.
// Single source of truth: delegates all path/scope rules to check-scope.ts and swift-check-steps.ts.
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
import { swiftGateStepsOf } from "./swift-check-steps";

type HostedGroup = "apple" | "application" | "static" | "voice";

interface HostedMatrixEntry {
  group: HostedGroup;
  label: string;
  runner: "ubuntu-24.04" | "xcode-27";
}

interface HostedPlanInput {
  changedFiles?: string[];
  dispatchGroup?: string;
  eventName: string;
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
    label: "Server & script tests (macOS)",
    runner: "xcode-27",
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

const planPullRequestMatrix = (files: string[]): HostedMatrixEntry[] => {
  const scope = scopeOf(files);
  if (!scope) {
    return [...ALL_HOSTED_MATRIX];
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
  const shouldRunApplication = !isNonProd || hasNonProdApplicationTests(files);

  const needed = new Set<HostedGroup>(["static"]);
  if (shouldRunVoice) {
    needed.add("voice");
  }
  if (shouldRunApplication) {
    needed.add("application");
  }
  if (shouldRunApple) {
    needed.add("apple");
  }
  return ALL_HOSTED_MATRIX.filter((entry: HostedMatrixEntry): boolean =>
    needed.has(entry.group)
  );
};

/** Selects the hosted matrix entries required for a workflow event and diff. */
const planHostedMatrix = ({
  changedFiles,
  dispatchGroup,
  eventName,
}: HostedPlanInput): HostedMatrixEntry[] => {
  if (eventName === "workflow_dispatch") {
    const requested = dispatchGroup?.trim() || "all";
    if (requested === "all") {
      return [...ALL_HOSTED_MATRIX];
    }
    const matched = ALL_HOSTED_MATRIX.filter(
      (entry: HostedMatrixEntry): boolean => entry.group === requested
    );
    if (matched.length === 0) {
      throw new Error(`Unknown dispatch group: ${requested}`);
    }
    return matched;
  }

  if (eventName !== "pull_request" || changedFiles === undefined) {
    return [...ALL_HOSTED_MATRIX];
  }

  const files = changedFiles.filter(Boolean);
  if (files.length === 0) {
    return [...ALL_HOSTED_MATRIX];
  }

  return planPullRequestMatrix(files);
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

if (import.meta.main) {
  const { values } = parseScriptArgs({
    options: {
      base: { type: "string" },
      event: { type: "string" },
      "github-output": { type: "string" },
      group: { type: "string" },
      head: { type: "string" },
    },
    usage:
      "Usage: bun scripts/gates/hosted-plan.ts --event <name> [--group <group>] [--base <sha>] [--head <sha>] [--github-output <path>]",
  });
  const eventName = values.event?.trim() ?? "";
  if (!eventName) {
    throw new Error("Missing required --event");
  }
  const changedFiles =
    eventName === "pull_request"
      ? readPrChangedFiles(
          values.base?.trim() ?? "",
          values.head?.trim() || "HEAD"
        )
      : undefined;
  const matrix = planHostedMatrix({
    changedFiles,
    dispatchGroup: values.group,
    eventName,
  });
  const outputPath = values["github-output"]?.trim();
  if (outputPath) {
    await appendFile(
      outputPath,
      `matrix=${JSON.stringify(matrix)}\nhas_jobs=${matrix.length > 0 ? "true" : "false"}\n`
    );
  }
  process.stdout.write(
    `Planned hosted groups (${eventName}): ${matrix.map((entry) => entry.group).join(", ")}\n`
  );
}

export type { HostedGroup, HostedMatrixEntry, HostedPlanInput };
export { ALL_HOSTED_MATRIX, planHostedMatrix };
