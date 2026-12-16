import { describe, expect, test as it } from "bun:test";
import { ALL_HOSTED_MATRIX, planHostedMatrix } from "./hosted-plan";

const groupsOf = (entries: { group: string }[]): string[] =>
  entries.map((entry) => entry.group);
const allGroups = groupsOf([...ALL_HOSTED_MATRIX]);

describe("hosted CI push and dispatch planning", () => {
  it("runs all 4 groups on push to main and unfiltered dispatch", () => {
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: ["docs/architecture.md"],
          eventName: "push",
        })
      )
    ).toStrictEqual(allGroups);
    expect(
      groupsOf(
        planHostedMatrix({
          dispatchGroup: "all",
          eventName: "workflow_dispatch",
        })
      )
    ).toStrictEqual(allGroups);
  });

  it("allocates only the requested group on filtered workflow_dispatch", () => {
    expect(
      planHostedMatrix({
        dispatchGroup: "voice",
        eventName: "workflow_dispatch",
      })
    ).toStrictEqual([
      {
        group: "voice",
        label: "Voice tests (Linux)",
        runner: "ubuntu-24.04",
      },
    ]);
    expect(() =>
      planHostedMatrix({
        dispatchGroup: "bogus",
        eventName: "workflow_dispatch",
      })
    ).toThrow("Unknown dispatch group");
  });
});

describe("hosted CI pull request planning", () => {
  it("skips apple and voice on server-only PRs, but includes voice on core/ and push-relay", () => {
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: ["apps/server/src/memory/matters/store.ts"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(["static", "application"]);
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: ["apps/server/src/core/clock.ts"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(["static", "voice", "application"]);
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: ["apps/push-relay/src/index.ts"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(["static", "voice", "application"]);
  });

  it("includes apple on Swift files, wire fixtures, and Swift gate configs", () => {
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: ["apps/ios/Life/Views/Button.swift"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(["static", "application", "apple"]);
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: [".swiftlint.yml"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(["static", "apple"]);
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: ["fixtures/wire-contract.json"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(allGroups);
  });
});

describe("hosted CI pull request fallbacks", () => {
  it("runs only static on pure prose PRs and falls back to all groups on global files or unknown diff", () => {
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: ["plan/2026-12-16-ci-speed.md"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(["static"]);
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: ["package.json"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(allGroups);
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: [".github/workflows/portable.yml"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(allGroups);
    expect(
      groupsOf(
        planHostedMatrix({
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(allGroups);
  });
});
