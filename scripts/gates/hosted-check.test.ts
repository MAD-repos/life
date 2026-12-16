import { describe, expect, test as it } from "bun:test";
import { YAML } from "bun";
import { z } from "zod";
import { checkCommands } from "./check-commands";
import { hostedGroups, hostedSteps, scopedHostedSteps } from "./hosted-check";
import { ALL_HOSTED_MATRIX } from "./hosted-plan";
import { swiftGateStepsOf } from "./swift-check-steps";

const unsafeConfig =
  /secrets\.|environment:|self-hosted|pull_request_target|persist-credentials: true/u;
const compare = (a: string, b: string): number => a.localeCompare(b);
const workflowSchema = z.object({
  jobs: z.object({
    check: z.object({
      if: z.string(),
      needs: z.string(),
      steps: z.array(z.object({ run: z.string().optional() })),
      strategy: z.object({
        matrix: z.object({
          include: z.string(),
        }),
      }),
    }),
    plan: z.object({
      if: z.string(),
      outputs: z.record(z.string(), z.string()),
      "runs-on": z.string(),
      steps: z.array(z.object({ run: z.string().optional() })),
    }),
  }),
  on: z.unknown(),
  permissions: z.unknown(),
});

describe("hosted check commands", () => {
  it("each synthetic command runs once, with no private gate or proof writer", () => {
    const { steps, macSteps } = checkCommands(false);
    const all = {
      ...steps,
      ...macSteps,
      ...swiftGateStepsOf([], true, "darwin"),
    };
    const local = new Set(["baselines", "cases", "scrub", "voice eval"]);
    const selected = Object.keys(hostedGroups).flatMap((group) =>
      hostedSteps(group, "darwin")
    );
    expect(selected.map((step) => step.name).sort(compare)).toStrictEqual(
      Object.keys(all)
        .filter((name) => !local.has(name))
        .sort(compare)
    );
    expect(
      hostedSteps("apple", "darwin").find((step) => step.name === "periphery")
        ?.command
    ).toContain("--reuse-indexes");
    expect(() => hostedSteps("scrub")).toThrow();
    expect(() => hostedSteps("apple", "linux")).toThrow();
  });
});

describe("hosted workflow", () => {
  it("looks up the planned Apple key and only saves successful unfiltered proof", async () => {
    const source = await Bun.file(".github/workflows/portable.yml").text();
    expect(source).toContain("{{ steps.digests.outputs.apple_key }}");
    expect(source).toContain("steps.proof-apple.outputs.cache-hit");
    const save = source.slice(source.indexOf("- name: Save group proof cache"));
    expect(save).toContain("if: success() && inputs.filter == ''");
    expect(save).toContain("{{ matrix.proofKey }}");
  });

  it("runs planned synthetic groups read-only on main, pull requests and branch dispatch without credentials", async () => {
    const source = await Bun.file(".github/workflows/portable.yml").text();
    const workflow = workflowSchema.parse(YAML.parse(source));
    expect(workflow.on).toMatchObject({
      pull_request: { branches: ["main"] },
      push: { branches: ["main"] },
    });
    expect(workflow.permissions).toStrictEqual({ contents: "read" });
    expect(source).not.toMatch(unsafeConfig);
    expect(workflow.jobs.plan.if).toContain("workflow_dispatch");
    expect(workflow.jobs.plan["runs-on"]).toBe("ubuntu-24.04");
    expect(workflow.jobs.plan.outputs.matrix).toContain("steps.plan.outputs");
    expect(workflow.jobs.plan.steps.at(-1)?.run).toContain(
      "bun scripts/gates/hosted-plan.ts"
    );
    const job = workflow.jobs.check;
    expect(job.needs).toBe("plan");
    expect(job.strategy.matrix.include).toContain(
      "fromJSON(needs.plan.outputs.matrix)"
    );
    expect(
      ALL_HOSTED_MATRIX.map((row): string => row.group).sort(compare)
    ).toStrictEqual(Object.keys(hostedGroups).sort(compare));
    for (const { group, runner } of ALL_HOSTED_MATRIX) {
      expect(runner).toBe(group === "apple" ? "xcode-27" : "ubuntu-24.04");
    }
    expect(source).toContain("/Applications/Xcode_27.2.app/Contents/Developer");
    expect(
      job.steps.some((step) =>
        step.run?.includes('bun scripts/gates/hosted-check.ts "$GROUP"')
      )
    ).toBe(true);
  });
});

describe("hosted PR scoping", () => {
  it("scopes PR steps for Swift contracts, application tests, and touched Swift targets", async () => {
    const swiftStatic = await scopedHostedSteps(
      "static",
      "58bee7e8",
      ["apps/ios/Life/Views/Button.swift"],
      "linux"
    );
    expect(
      swiftStatic.some((step) => step.name === "swift contract tests")
    ).toBe(true);
    const macApple = await scopedHostedSteps(
      "apple",
      "58bee7e8",
      ["apps/mac/Sources/LifeApp/App.swift"],
      "darwin"
    );
    expect(macApple.map((step) => step.name)).toContain("swift test life");
    expect(macApple.map((step) => step.name)).not.toContain("xcodebuild");
    expect(macApple.map((step) => step.name)).not.toContain("swift test");
    const serverApp = await scopedHostedSteps(
      "application",
      "58bee7e8",
      ["apps/server/src/memory/matters/store.ts"],
      "darwin"
    );
    expect(serverApp.find((step) => step.name === "test")?.command).toContain(
      "--changed=58bee7e8"
    );
  });
});
