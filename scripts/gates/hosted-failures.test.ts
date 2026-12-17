import { describe, expect, test } from "bun:test";
import { labelsOf } from "./hosted-failures";

const logOf = (sha: string, body: string, gate = "types"): string =>
  [
    `checked static ${sha}`,
    `##[group]${gate} (1.3s)`,
    body,
    `[1.3s] ${gate} failed (1)`,
    `error: Failed hosted checks: ${gate}`,
  ]
    .map((line) => `2026-12-17T13:26:11.6004191Z ${line}`)
    .join("\n");
const issue = "src/a.ts(12,4): error TS123: bad call";
const compare = (head: string, base: string): string[] =>
  labelsOf("static", "head", "base", head, base);
const bucket = (...members: string[]): string =>
  [
    ...members.map((id) => `finding lint.json: rule: ${id}`),
    `lint.json:1: rule: ${members.length} findings, ceiling 0; remove new findings`,
  ].join("\n");

describe("hosted failures on an exact base", () => {
  test("ignores positions but consumes each matching gate, file, rule and message once", () => {
    const lines = [
      issue.replace("12,4", "33,2"),
      issue,
      issue.replace("123", "124"),
      issue.replace("bad", "new"),
      issue.replace("a.ts", "b.ts"),
    ];
    expect(
      compare(logOf("head", lines.join("\n")), logOf("base", issue))
    ).toStrictEqual(
      lines.map(
        (line, i) => `${i === 0 ? "inherited" : "new"}: static / types: ${line}`
      )
    );
    expect(
      compare(logOf("head", issue), logOf("base", issue, "design types"))[0]
    ).toStartWith("new:");
  });
  test("missing, stale, wrong-group or partial evidence is new", () => {
    for (const log of [
      "",
      logOf("old", issue),
      logOf("base", issue).replace("static", "voice"),
      logOf("base", issue).split("error: Failed")[0] ?? "",
    ]) {
      expect(compare(logOf("head", issue), log)[0]).toStartWith("new:");
    }
    expect(compare("", logOf("base", issue))[0]).toStartWith("new:");
  });
  test("a ceiling requires an occurrence-by-occurrence subset even at equal or lower counts", () => {
    const base = logOf("base", bucket("a", "b"), "biome");
    for (const row of [bucket("a", "b"), bucket("b")]) {
      expect(compare(logOf("head", row, "biome"), base)[0]).toStartWith(
        "inherited:"
      );
    }
    for (const row of [
      bucket("a", "b", "c"),
      bucket("a", "c"),
      bucket("a", "a"),
      bucket("c"),
      bucket("a").split("\n")[1] ?? "",
    ]) {
      expect(compare(logOf("head", row, "biome"), base)[0]).toStartWith("new:");
    }
  });
});
