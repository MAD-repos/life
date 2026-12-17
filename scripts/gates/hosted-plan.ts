// Plans which hosted CI check groups must run for an event, diff, and proof-cache hits.
// Single source of truth: delegates all path/scope rules to check-scope.ts, hosted-digest.ts and swift-check-steps.ts.
import { appendFile } from "node:fs/promises";
import { sha256Hex } from "@life/server/src/core/hash";
import { parseScriptArgs } from "../shared/script-cli";
import {
  isDesignFile,
  isNonProductionOnly,
  isSwiftFile,
  NON_IMPORT_EDGES,
  readChangedPaths,
  scopeOf,
} from "./check-scope";
import { scopedHostedSteps } from "./hosted-check";
import { doesAffectHostedGroup, readHostedGroupDigests } from "./hosted-digest";
import { swiftGateStepsOf } from "./swift-check-steps";

type HostedGroup = "apple" | "application" | "static" | "voice";

interface HostedMatrixEntry {
  group: HostedGroup;
  label: string;
  proofKey?: string;
  runner: "ubuntu-24.04" | "xcode-27";
}

interface HostedPlanInput {
  changedFiles?: string[];
  dispatchGroup?: string;
  eventName: string;
  filter?: string;
  proofKeys?: Partial<Record<HostedGroup, string>>;
  ref?: string;
  skipGroups?: readonly string[];
  title?: string;
}

const BRANCH_REF_PREFIX = "refs/heads/";
const PROMOTE_REF_PREFIX = "refs/heads/promote/";
const PROMOTE_BRANCH_PREFIX = "promote/";

/** Promotion dispatches (titled or on promote/* refs) always verify in full. */
const isPromotionDispatch = (ref?: string, title?: string): boolean => {
  const normalizedRef = ref?.trim() ?? "";
  return (
    (title ?? "") !== "" ||
    normalizedRef.startsWith(PROMOTE_REF_PREFIX) ||
    normalizedRef.startsWith(PROMOTE_BRANCH_PREFIX)
  );
};

/** Proof reuse on workflow_dispatch is restricted to unfiltered, non-promotion branch dispatches. */
const canReuseDispatchProof = ({
  filter,
  ref,
  title,
}: {
  filter?: string;
  ref?: string;
  title?: string;
}): boolean => {
  if ((filter ?? "") !== "" || isPromotionDispatch(ref, title)) {
    return false;
  }
  const normalizedRef = ref?.trim() ?? "";
  return normalizedRef.startsWith(BRANCH_REF_PREFIX);
};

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

const withProofKeys = (
  entries: readonly HostedMatrixEntry[],
  proofKeys?: Partial<Record<HostedGroup, string>>
): HostedMatrixEntry[] =>
  entries.map((entry: HostedMatrixEntry): HostedMatrixEntry => {
    const proofKey = proofKeys?.[entry.group];
    return proofKey ? { ...entry, proofKey } : { ...entry };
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
  proofKeys,
  dispatchGroup,
  eventName,
  filter,
  ref,
  skipGroups = [],
  title,
}: HostedPlanInput): HostedMatrixEntry[] => {
  if (eventName === "workflow_dispatch") {
    const requested = dispatchGroup?.trim() || "all";
    const selected =
      requested === "all"
        ? ALL_HOSTED_MATRIX
        : ALL_HOSTED_MATRIX.filter(
            (entry: HostedMatrixEntry): boolean => entry.group === requested
          );
    if (selected.length === 0) {
      throw new Error(`Unknown dispatch group: ${requested}`);
    }
    const skipSet = canReuseDispatchProof({ filter, ref, title })
      ? new Set(skipGroups.filter(Boolean))
      : new Set<string>();
    const planned = selected.filter(
      (entry: HostedMatrixEntry): boolean =>
        entry.group === "static" || !skipSet.has(entry.group)
    );
    return withProofKeys(planned, proofKeys);
  }

  // A push to main only refreshes main's Swift build cache. Nobody waits on it; promotion verifies in full.
  if (eventName === "push") {
    return withProofKeys(
      ALL_HOSTED_MATRIX.filter(
        (entry: HostedMatrixEntry): boolean => entry.group === "apple"
      ),
      proofKeys
    );
  }

  if (eventName !== "pull_request" || changedFiles === undefined) {
    return withProofKeys(ALL_HOSTED_MATRIX, proofKeys);
  }

  const files = changedFiles.filter(Boolean);
  if (files.length === 0) {
    return withProofKeys(ALL_HOSTED_MATRIX, proofKeys);
  }

  const skipSet =
    (filter ?? "") === ""
      ? new Set(skipGroups.filter(Boolean))
      : new Set<string>();
  return withProofKeys(planPullRequestMatrix(files, skipSet), proofKeys);
};

const BASE_PREFIX_LENGTH = 8;

// Swift gates compare their inventories against the merge base. Run them on every inventory edit.
const APPLE_BASELINE =
  /^scripts\/gates\/(?:swiftlint|swift-ast|periphery)-baseline\.json$/u;

// Other groups can use --changed=<base>.
const proofKeysOf = async (
  digests: Record<HostedGroup, string> | undefined,
  eventName: string,
  base: string,
  changedFiles?: string[]
): Promise<Partial<Record<HostedGroup, string>>> => {
  const isPr = eventName === "pull_request";
  if (
    !digests ||
    (isPr && (!(base && changedFiles) || changedFiles.length === 0))
  ) {
    return {};
  }
  const scope = isPr ? `pr-${base.slice(0, BASE_PREFIX_LENGTH)}` : "full";
  const steps = await scopedHostedSteps(
    "apple",
    isPr ? base : "",
    changedFiles ?? [],
    "darwin"
  );
  const appleScope = sha256Hex(JSON.stringify(steps.map((step) => step.name)));
  return {
    ...(isPr && changedFiles?.some((path) => APPLE_BASELINE.test(path)) === true
      ? {}
      : { apple: `hosted-proof-v2-apple-${digests.apple}-${appleScope}` }),
    application: `hosted-proof-v1-application-${digests.application}-${scope}`,
    voice: `hosted-proof-v1-voice-${digests.voice}-${scope}`,
  };
};

const CLI_OPTIONS = {
  options: {
    base: { type: "string" },
    event: { type: "string" },
    filter: { type: "string" },
    "github-output": { type: "string" },
    group: { type: "string" },
    head: { type: "string" },
    mode: { type: "string" },
    ref: { type: "string" },
    "skip-groups": { type: "string" },
    title: { type: "string" },
  },
  usage:
    "Usage: bun scripts/gates/hosted-plan.ts --event <name> [--mode digests|matrix] [--group <group>] [--ref <ref>] [--title <title>] [--filter <path>] [--base <sha>] [--head <sha>] [--skip-groups <csv>] [--github-output <path>]",
} as const;

const reusedGroupsOf = (
  input: HostedPlanInput,
  matrix: readonly HostedMatrixEntry[]
): string[] => {
  const isReusable =
    input.eventName === "pull_request" ||
    (input.eventName === "workflow_dispatch" &&
      canReuseDispatchProof({
        filter: input.filter,
        ref: input.ref,
        title: input.title,
      }));
  if (!isReusable) {
    return [];
  }
  const plannedGroups = new Set<string>(matrix.map((entry) => entry.group));
  return (input.skipGroups ?? []).filter(
    (group: string): boolean => group !== "static" && !plannedGroups.has(group)
  );
};

const runCli = async (): Promise<void> => {
  const { values } = parseScriptArgs(CLI_OPTIONS);
  const eventName = values.event?.trim() ?? "";
  if (!eventName) {
    throw new Error("Missing required --event");
  }
  const base = values.base?.trim() ?? "";
  const head = values.head?.trim() || "HEAD";
  const outputPath = values["github-output"]?.trim() ?? "";
  const changedFiles =
    eventName === "pull_request" && base
      ? readChangedPaths(".", `${base}...${head}`)
      : undefined;
  const keys = await proofKeysOf(
    readHostedGroupDigests(".", head),
    eventName,
    base,
    changedFiles
  );

  if (values.mode?.trim() === "digests") {
    if (outputPath) {
      await appendFile(
        outputPath,
        `voice_key=${keys.voice ?? ""}\napplication_key=${keys.application ?? ""}\napple_key=${keys.apple ?? ""}\n`
      );
    }
    return;
  }

  const skipGroups = (values["skip-groups"] ?? "")
    .split(",")
    .map((item: string): string => item.trim())
    .filter(Boolean);
  const planInput: HostedPlanInput = {
    changedFiles,
    dispatchGroup: values.group,
    eventName,
    filter: values.filter,
    proofKeys: keys,
    ref: values.ref,
    skipGroups,
    title: values.title,
  };
  const matrix = planHostedMatrix(planInput);
  if (outputPath) {
    await appendFile(
      outputPath,
      `matrix=${JSON.stringify(matrix)}\nhas_jobs=${matrix.length > 0 ? "true" : "false"}\n`
    );
  }
  const reusedGroups = reusedGroupsOf(planInput, matrix);
  const reusedNote =
    reusedGroups.length > 0 ? ` (reused: ${reusedGroups.join(", ")})` : "";
  process.stdout.write(
    `Planned hosted groups (${eventName}): ${matrix.map((entry) => entry.group).join(", ") || "none"}${reusedNote}\n`
  );
};

if (import.meta.main) {
  await runCli();
}

export type { HostedGroup, HostedMatrixEntry, HostedPlanInput };
export {
  ALL_HOSTED_MATRIX,
  canReuseDispatchProof,
  isPromotionDispatch,
  planHostedMatrix,
  proofKeysOf,
};
