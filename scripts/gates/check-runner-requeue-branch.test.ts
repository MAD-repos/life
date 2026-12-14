import { describe, expect, it } from "bun:test";
import { TIMEOUT_MS } from "./check-runner-fixture";
import { readAdmissions } from "./check-runner-requeue-fixture";

describe("invalidated-light-check", (): void => {
  if (process.platform !== "darwin") {
    return;
  }
  it(
    "releases the light lock before the stale branch check resumes",
    async (): Promise<void> => {
      const runner = [process.execPath, "--no-env-file"];
      expect(await readAdmissions(runner, "")).toStrictEqual([
        ["1", "", ""],
        ["light", "default"],
      ]);
    },
    TIMEOUT_MS
  );
});
