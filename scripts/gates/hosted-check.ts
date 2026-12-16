// Read-only, synthetic diagnostics. Deliberately no check-trees writer or local gate bypass.
import { mkdir } from "node:fs/promises";
import { parseScriptArgs, startScriptProcess } from "../shared/script-cli";
import { mapPool } from "../shared/worker-pool";
import { checkCommands } from "./check-commands";
import { prepareTestTimings } from "./slow-tests";
import { swiftGateStepsOf } from "./swift-check-steps";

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
): { name: string; command: string[] }[] => {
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
    return { command, name };
  });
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
  let selected: { command: string[]; name: string }[];
  if (!filter) {
    selected = hostedSteps(group ?? "");
  } else if (group === "application" || group === "voice") {
    selected = [
      {
        command: ["bun", "test", "--isolate", "--timeout", "30000", filter],
        name: `filtered (${filter})`,
      },
    ];
  } else {
    selected = [];
  }
  await mkdir(".build", { recursive: true });
  await prepareTestTimings();
  const failed: string[] = [];
  await mapPool(selected, 1, async ({ name, command }): Promise<void> => {
    process.stdout.write(`::group::${name}\n`);
    const child = startScriptProcess(command, {
      stdout: "inherit",
      stderr: "inherit",
    });
    const code = await child.exited;
    process.stdout.write("::endgroup::\n");
    if (code !== 0) {
      failed.push(name);
    }
  });
  if (failed.length > 0) {
    throw new Error(`Failed hosted checks: ${failed.join(", ")}`);
  }
}

export { hostedGroups, hostedSteps };
