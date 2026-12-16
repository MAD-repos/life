import { describe, expect, test as it } from "bun:test";
import {
  ALL_HOSTED_MATRIX,
  planHostedMatrix,
  proofKeysOf,
} from "./hosted-plan";

const groupsOf = (entries: { group: string }[]): string[] =>
  entries.map((entry) => entry.group);
const allGroups = groupsOf([...ALL_HOSTED_MATRIX]);

describe("hosted CI push and dispatch planning", () => {
  it("refreshes only the Swift cache on push to main and runs all 4 groups on unfiltered dispatch", () => {
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: ["apps/ios/Life/App.swift"],
          eventName: "push",
          skipGroups: ["application", "apple", "voice"],
        })
      )
    ).toStrictEqual(["apple"]);
    expect(
      groupsOf(
        planHostedMatrix({
          dispatchGroup: "all",
          eventName: "workflow_dispatch",
          skipGroups: ["application"],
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
  it("skips apple and voice on server-only PRs, and skips application on pure Swift UI PRs", () => {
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
          changedFiles: ["apps/ios/Life/Views/Button.swift"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(["static", "apple"]);
  });

  it("skips already-proven groups on mixed-PR follow-up commits while keeping static", () => {
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: [
            "apps/server/src/memory/matters/store.ts",
            "apps/ios/Life/Views/Button.swift",
          ],
          eventName: "pull_request",
          skipGroups: ["application", "static"],
        })
      )
    ).toStrictEqual(["static", "apple"]);
  });
});

describe("hosted CI pull request wire and fallback rules", () => {
  it("includes voice on core/ and push-relay, and all groups on wire fixtures", () => {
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
    expect(
      groupsOf(
        planHostedMatrix({
          changedFiles: ["fixtures/wire-contract.json"],
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(allGroups);
  });

  it("runs only static on prose PRs and falls back to all groups on global files or unknown diff", () => {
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
          eventName: "pull_request",
        })
      )
    ).toStrictEqual(allGroups);
  });
});

const digests = {
  apple: "apple",
  application: "app",
  static: "static",
  voice: "voice",
};
const ios = ["apps/ios/Life/Views/Button.swift"];
const pr = "pull_request";

describe("swift proof reuse across PR bases", () => {
  it("uses the same lookup and save key when only unrelated server code changed", async () => {
    const before = await proofKeysOf(digests, pr, "aaaa1111", ios);
    const changedFiles = [...ios, "apps/server/src/memory/store.ts"];
    const after = await proofKeysOf(digests, pr, "bbbb2222", changedFiles);
    expect(before.apple).toBeTruthy();
    expect(after.apple).toBe(before.apple);
    expect(after.application).not.toBe(before.application);
    expect(after.voice).not.toBe(before.voice);
    const input = { changedFiles, eventName: pr, proofKeys: after };
    expect(
      planHostedMatrix(input).find((row) => row.group === "apple")?.proofKey
    ).toBe(before.apple);
    expect(
      groupsOf(planHostedMatrix({ ...input, skipGroups: ["apple"] }))
    ).toStrictEqual(["static", "application"]);
  });

  it("rejects different inputs or steps, including a change from scoped to full checks", async () => {
    const base = "aaaa1111";
    const original = await proofKeysOf(digests, pr, base, ios);
    const changed = await proofKeysOf(
      { ...digests, apple: "new" },
      pr,
      base,
      ios
    );
    const mac = await proofKeysOf(digests, pr, base, ["apps/mac/App.swift"]);
    const global = await proofKeysOf(digests, pr, base, [
      ...ios,
      "package.json",
    ]);
    expect(changed.apple).not.toBe(original.apple);
    expect(mac.apple).not.toBe(original.apple);
    expect(global.apple).not.toBe(original.apple);
    expect(global.apple).toBe((await proofKeysOf(digests, "push", "")).apple);
  });

  it("runs Apple gates again when their baseline comparison depends on the base", async () => {
    const keys = await proofKeysOf(digests, pr, "aaaa1111", [
      ...ios,
      "scripts/gates/swiftlint-baseline.json",
    ]);
    expect(keys.apple).toBeUndefined();
    expect(keys.voice).toBeTruthy();
  });

  it("does not offer proof keys for unknown PR inputs", async () => {
    expect(await proofKeysOf(undefined, pr, "aaaa1111", ios)).toStrictEqual({});
    expect(await proofKeysOf(digests, pr, "aaaa1111")).toStrictEqual({});
    expect(await proofKeysOf(digests, pr, "aaaa1111", [])).toStrictEqual({});
  });
});
