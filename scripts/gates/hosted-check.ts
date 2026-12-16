// Read-only, synthetic diagnostics. Deliberately no check-trees writer or local gate bypass.
import { mkdir } from "node:fs/promises";
import { parseScriptArgs, startScriptProcess } from "../shared/script-cli";
import { mapPool } from "../shared/worker-pool";
import { checkCommands } from "./check-commands";
import { prepareTestTimings } from "./slow-tests";
import { swiftGateStepsOf } from "./swift-check-steps";

const STATIC_CONCURRENCY = 4;

const hostedGroups = {
  application: ["test"],
  apple: [
    "swift format",
    "swiftlint",
    "swift ast",
    "swift ast fixtures",
    "swift test",
    "swift test mac",
    "swift test life",
    "xcodebuild",
    "periphery",
  ],
  static: [
    "biome",
    "types",
    "design types",
    "fallow",
    "dupes",
    "identity test",
    "naming retirement",
    "openapi",
    "py compile",
    "what leaves",
  ],
  voice: ["voice test"],
};

const hostedSteps = (
  group: string,
  platform = process.platform
): { command: string[]; name: string }[] => {
  const names = Object.entries(hostedGroups).find(
    ([key]) => key === group
  )?.[1];
  if (!names) {
    throw new Error("Unknown hosted check group");
  }
  const { steps, macSteps } = checkCommands(false);
  const available: Record<string, string[]> = {
    ...steps,
    ...macSteps,
    ...swiftGateStepsOf([], true, platform),
  };
  return names.map((name: string) => {
    const command = available[name];
    if (!command) {
      throw new Error(`Missing hosted command: ${name}`);
    }
    if (group === "apple" && name === "periphery") {
      return { command: [...command, "--reuse-indexes"], name };
    }
    return { command, name };
  });
};

const runHostedStep = async (
  { command, name }: { command: string[]; name: string },
  isParallel: boolean
): Promise<number> => {
  if (!isParallel) {
    process.stdout.write(`::group::${name}\n`);
    const child = startScriptProcess(command, {
      stderr: "inherit",
      stdout: "inherit",
    });
    const code = await child.exited;
    process.stdout.write("::endgroup::\n");
    return code;
  }
  const child = startScriptProcess(command, {
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  process.stdout.write(`::group::${name}\n`);
  if (stdout) {
    process.stdout.write(stdout);
  }
  if (stderr) {
    process.stdout.write(stderr);
  }
  process.stdout.write("::endgroup::\n");
  return code;
};

const selectSteps = (
  group: string,
  filter: string
): { command: string[]; name: string }[] => {
  if (!filter) {
    return hostedSteps(group);
  }
  if (group === "application" || group === "voice") {
    return [
      {
        command: ["bun", "test", "--isolate", "--timeout", "30000", filter],
        name: `filtered (${filter})`,
      },
    ];
  }
  return [];
};

if (import.meta.main) {
  const {
    positionals: [group],
    values,
  } = parseScriptArgs({
    allowPositionals: true,
    options: {
      filter: { type: "string" },
    },
  });
  const filter = values.filter?.trim() ?? "";
  if (filter.startsWith("-")) {
    throw new Error("Hosted test filter must be a test path, not a flag");
  }
  const selected = selectSteps(group ?? "", filter);
  await mkdir(".build", { recursive: true });
  await prepareTestTimings();
  const failed: string[] = [];
  const concurrency = group === "static" && !filter ? STATIC_CONCURRENCY : 1;
  const isParallel = concurrency > 1;
  await mapPool(selected, concurrency, async (step): Promise<void> => {
    const code = await runHostedStep(step, isParallel);
    if (code !== 0) {
      failed.push(step.name);
    }
  });
  if (failed.length > 0) {
    throw new Error(`Failed hosted checks: ${failed.join(", ")}`);
  }
}

export { hostedGroups, hostedSteps };
