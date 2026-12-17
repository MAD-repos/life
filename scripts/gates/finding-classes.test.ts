import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { execSyncResult } from "../shared/script-cli";
import { testWorkspace } from "../shared/test-workspace";
import { classOf, LISTED_STEPS, toolOfBaseline } from "./finding-classes";
import {
  keyedBaselineProblemsOf,
  splitKeyedProblemsOf,
} from "./findings-baseline";

describe("classOf key parsing and defaults", () => {
  test("classifies Biome standard, nursery, flagged, plugin and default keys", () => {
    expect(classOf("biome", "lint/nursery/noFloatingPromises")).toBe("blocks");
    expect(classOf("biome", "lint/nursery/useAwaitThenable")).toBe("blocks");
    expect(classOf("biome", "lint/nursery/useAtomicUpdates")).toBe("blocks");
    expect(classOf("biome", "lint/security/noSecrets")).toBe("blocks");
    expect(classOf("biome", "lint/suspicious/noFocusedTests")).toBe("blocks");
    // Flagged rules keep blocking until the owner decides otherwise.
    expect(classOf("biome", "lint/suspicious/noExplicitAny")).toBe("blocks");
    expect(classOf("biome", "lint/nursery/noUnsafeReturn")).toBe("blocks");
    expect(classOf("biome", "lint/suspicious/noConsole")).toBe("blocks");
    // Listed rules.
    expect(classOf("biome", "lint/nursery/useExplicitType")).toBe("listed");
    expect(classOf("biome", "lint/nursery/noNull")).toBe("listed");
    expect(classOf("biome", "lint/suspicious/noShadow")).toBe("listed");
    expect(classOf("biome", "lint/suspicious/noExportsInTest")).toBe("listed");
    expect(classOf("biome", "format")).toBe("listed");
    expect(classOf("biome", "assist/source/organizeImports")).toBe("listed");
    // Plugin keys (`path:message`), including messages containing a colon.
    expect(
      classOf(
        "biome",
        "apps/server/src/x.ts:Export sends only with an AnsweredSend parameter"
      )
    ).toBe("blocks");
    expect(
      classOf(
        "biome",
        "apps/server/src/x.ts:An async interval overlaps its own slow turns: chain setTimeout"
      )
    ).toBe("blocks");
    expect(
      classOf("biome", "apps/server/src/x.ts:Log through core/log, not console")
    ).toBe("blocks");
    expect(
      classOf(
        "biome",
        "apps/server/src/x.ts:An xOf function is pure and synchronous"
      )
    ).toBe("listed");
    expect(classOf("biome", "scripts/x.ts:Use parseScriptArgs")).toBe("listed");
    expect(
      classOf("biome", "apps/server/src/x.ts:Unknown plugin diagnostic")
    ).toBe("blocks");
    // Defaults for unknown Biome rules.
    expect(classOf("biome", "lint/style/futureStyleRule")).toBe("listed");
    expect(classOf("biome", "lint/complexity/futureComplexityRule")).toBe(
      "listed"
    );
    expect(classOf("biome", "lint/performance/futurePerfRule")).toBe("listed");
    expect(classOf("biome", "assist/source/futureAssistRule")).toBe("listed");
    expect(classOf("biome", "lint/nursery/futureUnknownNursery")).toBe(
      "blocks"
    );
    expect(classOf("biome", "lint/correctness/futureCorrectness")).toBe(
      "blocks"
    );
    expect(classOf("biome", "lint/suspicious/futureSuspicious")).toBe("blocks");
  });

  test("classifies Swift AST rule:file:line keys and bare rules", () => {
    expect(
      classOf(
        "swift-ast",
        "swift-unchecked-sendable:apps/ios/Kit/Foo.swift:final class Foo: @unchecked Sendable {"
      )
    ).toBe("blocks");
    expect(classOf("swift-ast", "swift-no-try-optional")).toBe("blocks");
    expect(classOf("swift-ast", "swift-no-detached-task")).toBe("blocks");
    expect(classOf("swift-ast", "swift-no-fixed-height-or-single-line")).toBe(
      "blocks"
    );
    expect(classOf("swift-ast", "swift-no-dispatch-main")).toBe("blocks");
    expect(classOf("swift-ast", "swift-no-ambient-now")).toBe("listed");
    expect(
      classOf("swift-ast", "swift-no-ambient-now:apps/ios/Foo.swift:Date()")
    ).toBe("listed");
    expect(
      classOf("swift-ast", "swift-unknown-rule:apps/ios/Foo.swift:x")
    ).toBe("blocks");
  });

  test("classifies swiftlint production/, tests/, ceiling/ prefixes and bare rules", () => {
    expect(classOf("swiftlint", "production/force_unwrapping")).toBe("blocks");
    expect(classOf("swiftlint", "production/force_try")).toBe("blocks");
    expect(classOf("swiftlint", "tests/force_unwrapping")).toBe("listed");
    expect(classOf("swiftlint", "tests/force_try")).toBe("listed");
    expect(classOf("swiftlint", "ceiling/function_body_length")).toBe("listed");
    expect(classOf("swiftlint", "ceiling/file_length")).toBe("listed");
    expect(classOf("swiftlint", "explicit_type_interface")).toBe("listed");
    expect(classOf("swiftlint", "production/explicit_type_interface")).toBe(
      "listed"
    );
    expect(classOf("swiftlint", "implicitly_unwrapped_optional")).toBe(
      "blocks"
    );
    expect(classOf("swiftlint", "unhandled_throwing_task")).toBe("blocks");
    expect(classOf("swiftlint", "private_swiftui_state")).toBe("blocks");
    expect(classOf("swiftlint", "production/unknown_swiftlint_rule")).toBe(
      "blocks"
    );
    expect(classOf("swiftlint", "tests/unknown_swiftlint_rule")).toBe("blocks");
  });

  test("classifies fallow categories, dupes, periphery and baseline paths", () => {
    expect(classOf("fallow", "apps/x.ts:health/cyclomatic:fn")).toBe("listed");
    expect(classOf("fallow", "apps/x.ts:health/lines:fn")).toBe("listed");
    expect(classOf("fallow", "apps/x:shallow-directory")).toBe("listed");
    expect(classOf("fallow", "apps/x.ts:unused_exports:foo:")).toBe("listed");
    // Dependency-manifest findings block, like unused and unlisted dependencies.
    expect(classOf("fallow", "package.json:unused_catalog_entries:zod:")).toBe(
      "blocks"
    );
    expect(
      classOf("fallow", "package.json:unused_dependency_overrides:foo:")
    ).toBe("blocks");
    expect(classOf("fallow", "apps/x.ts:unused_files::")).toBe("listed");
    expect(
      classOf("fallow", "apps/x.ts:policy_violations:send-door:send")
    ).toBe("blocks");
    expect(classOf("fallow", "apps/x.ts:boundary_violations:a->b:")).toBe(
      "blocks"
    );
    expect(classOf("fallow", "apps/x.ts:circular_dependencies::")).toBe(
      "blocks"
    );
    expect(classOf("fallow", "apps/x.ts:unresolved_imports:missing:")).toBe(
      "blocks"
    );
    expect(classOf("fallow", "apps/x.ts:unlisted_dependencies:foo:")).toBe(
      "blocks"
    );
    expect(classOf("fallow", "apps/x.ts:unused_dependencies:foo:")).toBe(
      "blocks"
    );
    expect(classOf("fallow", "apps/x.ts:suppression:unused-exports")).toBe(
      "blocks"
    );
    expect(classOf("fallow", "apps/x.ts:unknown_category:x:")).toBe("blocks");
    expect(classOf("dupes", "apps/x.ts:clone-fingerprint")).toBe("listed");
    expect(classOf("periphery", "apps/ios/A.swift:class:Foo:unused")).toBe(
      "listed"
    );
    expect(toolOfBaseline("scripts/gates/biome-baseline.json")).toBe("biome");
    expect(toolOfBaseline("scripts/gates/swiftlint-baseline.json")).toBe(
      "swiftlint"
    );
    expect(toolOfBaseline("scripts/gates/swift-ast-baseline.json")).toBe(
      "swift-ast"
    );
    expect(toolOfBaseline("scripts/gates/fallow-baseline.json")).toBe("fallow");
    expect(toolOfBaseline("scripts/gates/fallow-dupes-baseline.json")).toBe(
      "dupes"
    );
    expect(toolOfBaseline("scripts/gates/periphery-baseline.json")).toBe(
      "periphery"
    );
    expect(LISTED_STEPS.has("dupes")).toBe(false);
    expect(LISTED_STEPS.has("swift format")).toBe(true);
    expect(LISTED_STEPS.has("biome")).toBe(false);
  });

  test("splitKeyedProblemsOf separates listed from blocking and keeps invalid baselines blocking", () => {
    const keyed = keyedBaselineProblemsOf(
      {
        "lint/nursery/noFloatingPromises": 0,
        "lint/nursery/useExplicitType": 1,
        "lint/style/noMagicNumbers": -1,
      },
      {
        "lint/nursery/noFloatingPromises": 1,
        "lint/nursery/useExplicitType": 2,
        "lint/style/noMagicNumbers": 0,
      }
    );
    const split = splitKeyedProblemsOf("biome", keyed);
    expect(split.listed).toStrictEqual([
      "lint/nursery/useExplicitType: 2 findings, ceiling 1; remove new findings",
    ]);
    expect(split.blocking).toStrictEqual([
      "lint/nursery/noFloatingPromises: 1 findings, ceiling 0; remove new findings",
      "lint/style/noMagicNumbers: invalid baseline count",
    ]);
  });

  test("a raised ceiling for a listed rule still fails checkFindingBaseline", async () => {
    using ws = testWorkspace();
    const baselinePath = "scripts/gates/biome-baseline.json";
    await mkdir(join(ws.path, "scripts/gates"), { recursive: true });
    await writeFile(
      join(ws.path, baselinePath),
      '{"lint/nursery/useExplicitType": 1}\n'
    );
    const run = (...args: string[]) => execSyncResult(args, { cwd: ws.path });
    run("git", "init", "-q");
    run("git", "add", baselinePath);
    run(
      "git",
      "-c",
      "user.name=T",
      "-c",
      "user.email=t@example.invalid",
      "commit",
      "-qm",
      "base"
    );
    run("git", "update-ref", "refs/remotes/origin/main", "HEAD");
    // Raise the listed rule's ceiling from 1 to 2: must fail even though the rule is listed.
    await writeFile(
      join(ws.path, baselinePath),
      '{"lint/nursery/useExplicitType": 2}\n'
    );
    const helper = resolve("scripts/gates/findings-baseline.ts");
    const check = run(
      "bun",
      "-e",
      `import { checkFindingBaseline } from ${JSON.stringify(helper)}; checkFindingBaseline(${JSON.stringify(baselinePath)}, []);`
    );
    expect(check.code).toBe(1);
    expect(check.stderr).toContain("rose (1 -> 2)");
  });
});
