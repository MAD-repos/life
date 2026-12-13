import { describe, expect, it } from "bun:test";
import { join } from "node:path";

describe("publication-turn-recovery", () => {
  it("serializes worktrees and freezes only uncertain writes", async (): Promise<void> => {
    const child = Bun.spawn(
      ["python3", join(import.meta.dir, "publication_test.py")],
      { stderr: "pipe" }
    );
    const errors = await new Response(child.stderr).text();
    expect(await child.exited, errors).toBe(0);
  });
});
