import { describe, expect, it } from "bun:test";
import { TIMEOUT_MS } from "./check-runner-fixture";
import { runInvalidatedCheck } from "./check-runner-requeue-fixture";

describe("invalidated-light-check", (): void => {
  if (process.platform !== "darwin") {
    return;
  }
  it(
    "releases light for a quick job before requeuing a stale branch check",
    async (): Promise<void> => {
      expect(await runInvalidatedCheck(false)).toStrictEqual([
        "light",
        "light",
        "default",
      ]);
    },
    TIMEOUT_MS
  );
});
