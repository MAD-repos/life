import { describe, expect, it } from "bun:test";
import { join } from "node:path";

export const publicationTests = (group: "Contention" | "Recovery"): void => {
  describe("publication-turn-recovery", () => {
    it(`serializes worktrees and freezes only uncertain writes (${group})`, async (): Promise<void> => {
      const child = Bun.spawn(
        ["python3", join(import.meta.dir, "publication_test.py"), group],
        { stderr: "pipe" }
      );
      const errors = await new Response(child.stderr).text();
      expect(await child.exited, errors).toBe(0);
    });
  });
};
