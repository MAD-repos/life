import { describe, expect, test as it } from "bun:test";
import { YAML } from "bun";
import { z } from "zod";
import { checkCommands } from "./check-commands";
import {
  hostedGroups,
  hostedSteps,
  partitionAppleSteps,
  scopedHostedSteps,
} from "./hosted-check";
import { ALL_HOSTED_MATRIX } from "./hosted-plan";
import { phoneBuildCommand, swiftGateStepsOf } from "./swift-check-steps";

const unsafeConfig =
  /secrets\.|environment:|self-hosted|pull_request_target|persist-credentials: true/u;
const compare = (a: string, b: string): number => a.localeCompare(b);
const statusJob = z.object({
  env: z.record(z.string(), z.string()),
  if: z.string(),
  permissions: z.unknown(),
  steps: z
    .array(
      z.object({
        "continue-on-error": z.string().includes("env.STATE == 'pending'"),
        env: z.record(z.string(), z.string()),
        run: z.string(),
        uses: z.never().optional(),
      })
    )
    .length(1),
});
const workflowSchema = z.object({
  jobs: z.object({
    pending: statusJob,
    result: statusJob.extend({ needs: z.array(z.string()) }),
    check: z.object({
      permissions: z.never().optional(),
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
      permissions: z.never().optional(),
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

  it("partitions Apple steps into parallel linters, build/test targets, and post-build periphery", () => {
    const phases = partitionAppleSteps(hostedSteps("apple", "darwin"));
    expect(phases.linters.map((step) => step.name)).toStrictEqual([
      "swift format",
      "swiftlint",
      "swift ast",
      "swift ast fixtures",
    ]);
    expect(phases.builds.map((step) => step.name)).toStrictEqual([
      "swift test",
      "swift test mac",
      "swift test life",
      "xcodebuild",
    ]);
    expect(phases.indexScans.map((step) => step.name)).toStrictEqual([
      "periphery",
    ]);
  });

  it("phoneBuildCommand caches xcodegen output and separates cloned SourcePackages", () => {
    const cmd = phoneBuildCommand().join(" ");
    expect(cmd).toContain("--use-cache");
    expect(cmd).toContain(".build/SourcePackages");
  });
});

describe("base comparison", () => {
  it("runs only failed groups at the base without saving proof or granting write access", async () => {
    const source = await Bun.file(".github/workflows/portable.yml").text();
    const { jobs } = z
      .object({
        jobs: z.object({
          failed: z.object({
            if: z.string(),
            steps: z.array(z.object({ run: z.string() })),
          }),
          baseline: z.object({
            needs: z.array(z.string()),
            "continue-on-error": z.boolean(),
            strategy: z.unknown(),
            steps: z.array(
              z.object({
                name: z.string().optional(),
                if: z.string().optional(),
                with: z.record(z.string(), z.unknown()).optional(),
              })
            ),
          }),
          compare: z.object({ permissions: z.unknown() }),
        }),
      })
      .parse(YAML.parse(source));
    expect(jobs.failed.if).toContain("needs.check.result == 'failure'");
    expect(jobs.failed.steps[0]?.run).toContain(
      'select(.conclusion == "failure")'
    );
    expect(jobs.baseline.needs).toStrictEqual(["plan", "failed"]);
    expect(jobs.baseline["continue-on-error"]).toBe(true);
    expect(JSON.stringify(jobs.baseline.strategy)).toContain(
      "fromJSON(needs.failed.outputs.matrix)"
    );
    expect(jobs.baseline.steps[0]?.with?.ref).toContain(
      "github.job == 'baseline' && needs.plan.outputs.base"
    );
    for (const name of ["Write group proof marker", "Save group proof cache"]) {
      expect(
        jobs.baseline.steps.find((step) => step.name === name)?.if
      ).toContain("github.job == 'check'");
    }
    expect(source).toContain(
      'gh api --allow-escape-sequences "$api/jobs/$job/logs" > "$job.log"'
    );
    expect(source).toContain('test -s "$job.log" ||');
    expect(jobs.compare.permissions).toStrictEqual({
      contents: "read",
      actions: "read",
    });
  });
});
describe("branch dispatch reporting", () => {
  it("isolates status writes from branch code and reports the checked head even on failure", async () => {
    const source = await Bun.file(".github/workflows/portable.yml").text();
    const { pending, result } = workflowSchema.parse(YAML.parse(source)).jobs;
    for (const job of [pending, result]) {
      expect(job.permissions).toStrictEqual({ statuses: "write" });
      expect(job.if).toContain("github.event_name == 'workflow_dispatch'");
      expect(job.if).toContain("github.ref_type == 'branch'");
      const [step] = job.steps;
      expect(step?.run).toContain("/statuses/$GITHUB_SHA");
      expect(step?.run).toContain("$runs/$GITHUB_RUN_ID");
      expect(step?.run).toContain("cancelled, superseded");
      expect(step?.env.CONTEXT).toContain("Life CI / ");
      expect(step?.env.CONTEXT).toContain("inputs.group");
      expect(step?.env.CONTEXT).toContain("(filtered)");
    }
    expect(pending.env.STATE).toBe("pending");
    expect(result.needs).toStrictEqual(["pending", "plan", "check", "compare"]);
    expect(result.if).toContain("always()");
    expect(result.env.STATE).toContain(
      "needs.check.result == 'failure' && 'failure' || contains(needs.*.result, 'cancelled') && 'error'"
    );
    expect(result.env.STATE).toContain(
      "needs.plan.result == 'success' && needs.check.result == 'success' && 'success' || 'failure'"
    );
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
    expect(source).not.toContain("brew install xcodegen");
    expect(source).toContain("bun scripts/gates/swift-cache-mtimes.ts restore");
    expect(source).toContain("bun scripts/gates/swift-cache-mtimes.ts save");
    expect(source).toContain("github.ref == 'refs/heads/main'");
  });

  it("runs planned synthetic groups read-only on dispatch and main's Swift refresh, never on PRs, without credentials", async () => {
    const source = await Bun.file(".github/workflows/portable.yml").text();
    const workflow = workflowSchema.parse(YAML.parse(source));
    expect(workflow.on).toMatchObject({
      push: {
        branches: ["main"],
        paths: expect.arrayContaining(["apps/ios/**"]),
      },
    });
    expect(workflow.on).not.toHaveProperty("pull_request");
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
