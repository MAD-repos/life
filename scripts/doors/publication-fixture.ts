import { describe, expect, it } from "bun:test";
import { join } from "node:path";

// The publisher's Python cases run real git repos: allow two minutes.
const PUBLICATION_TIMEOUT_MS = 120_000;

export const publicationTests = (
  group: "Contention" | "Interruption" | "Admission"
): void => {
  describe("publication-turn-recovery", () => {
    it(
      `checks publication safety (${group})`,
      async (): Promise<void> => {
        const child = Bun.spawn(
          ["python3", join(import.meta.dir, "publication_test.py"), group],
          { stderr: "pipe" }
        );
        const errors = await new Response(child.stderr).text();
        expect(await child.exited, errors).toBe(0);
      },
      PUBLICATION_TIMEOUT_MS
    );
  });
};
