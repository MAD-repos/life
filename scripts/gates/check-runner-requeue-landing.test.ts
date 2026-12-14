import { describe, expect, it } from "bun:test";
import { TIMEOUT_MS } from "./check-runner-fixture";
import { readAdmissions } from "./check-runner-requeue-fixture";

describe("invalidated-light-check", (): void => {
  if (process.platform !== "darwin") {
    return;
  }
  it(
    "releases the light lock before the stale landing check resumes",
    async (): Promise<void> => {
      const runner = [process.execPath, "--no-env-file"];
      expect(await readAdmissions(runner, "land")).toStrictEqual([
        ["1", "land", "1"],
        ["light", "land"],
      ]);
    },
    TIMEOUT_MS
  );
});
