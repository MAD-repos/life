import { describe, expect, test as it } from "bun:test";
import { YAML } from "bun";
import { z } from "zod";
import { checkCommands } from "./check-commands";
import { hostedGroups, hostedSteps } from "./hosted-check";
import { swiftGateStepsOf } from "./swift-check-steps";

const unsafeConfig =
  /secrets\.|environment:|self-hosted|pull_request_target|persist-credentials: true/u;
const compare = (a: string, b: string): number => a.localeCompare(b);
const workflowSchema = z.object({
  on: z.unknown(),
  permissions: z.unknown(),
  jobs: z.object({
    check: z.object({
      if: z.string(),
      strategy: z.object({
        matrix: z.object({
          include: z.array(z.object({ group: z.string(), runner: z.string() })),
        }),
      }),
      steps: z.array(z.object({ run: z.string().optional() })),
    }),
  }),
});

describe("hosted checks", () => {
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
    expect(() => hostedSteps("scrub")).toThrow();
    expect(() => hostedSteps("apple", "linux")).toThrow();
  });

  it("runs all synthetic groups read-only on main, pull requests and branch dispatch without credentials", async () => {
    const source = await Bun.file(".github/workflows/portable.yml").text();
    const workflow = workflowSchema.parse(YAML.parse(source));
    expect(workflow.on).toMatchObject({
      pull_request: { branches: ["main"] },
      push: { branches: ["main"] },
    });
    expect(workflow.permissions).toStrictEqual({ contents: "read" });
    expect(source).not.toMatch(unsafeConfig);
    const job = workflow.jobs.check;
    expect(job.if).toContain("workflow_dispatch");
    expect(
      job.strategy.matrix.include
        .map((row: { group: string }) => row.group)
        .sort(compare)
    ).toStrictEqual(Object.keys(hostedGroups).sort(compare));
    for (const { group, runner } of job.strategy.matrix.include) {
      expect(runner).toBe(
        group === "static" || group === "voice" ? "ubuntu-24.04" : "xcode-27"
      );
    }
    expect(source).toContain("/Applications/Xcode_27.2.app/Contents/Developer");
    expect(job.steps.at(-1)?.run).toContain(
      'bun scripts/gates/hosted-check.ts "$GROUP"'
    );
  });
});
