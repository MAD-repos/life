import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitOut } from "@life/server/src/core/git";
import { finishDismissals } from "@life/server/src/host/backups/migrate-request-dismissals";

const original = {
  at: "2026-01-01T00:00:00Z",
  ref: "dec_000000000001",
  schemaVersion: 1,
};
const oldLine = JSON.stringify({ ...original, kind: "decision-dismissed" });
const newLine = JSON.stringify({
  ...original,
  kind: "owner-request-dismissed",
});
type Git = (...args: string[]) => string;
const seedGit = async (root: string, data: string, git: Git): Promise<void> => {
  await mkdir(join(data, "memory"), { recursive: true });
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "commit.gpgSign", "false");
  git("config", "core.hooksPath", root);
  await writeFile(join(data, "memory/corrections.jsonl"), oldLine);
  await writeFile(join(data, "other"), "untouched");
  git("add", "other");
  await writeFile(join(root, "pre-commit"), "#!/bin/sh\nexit 1\n", {
    mode: 0o700,
  });
};
const recovery = async (
  root: string
): Promise<{ git: Git; marker: string; migrate: () => Promise<void> }> => {
  const data = join(root, "data");
  const git = (...args: string[]): string => gitOut(data, args);
  const migrate = (): Promise<void> =>
    finishDismissals(
      root,
      (_root: string, run: () => Promise<void>): Promise<void> => run()
    );
  const marker = join(root, "request-dismissals/complete.json");
  await seedGit(root, data, git);
  return { git, marker, migrate };
};
const readCommit = (
  git: Git
): { committed: string; pending: string; count: string } => ({
  committed: git("show", "HEAD:memory/corrections.jsonl"),
  pending: git("diff", "--cached", "--name-only").trim(),
  count: git("rev-list", "--count", "HEAD").trim(),
});
describe("request-vocabulary commit recovery", (): void => {
  it("retries a failed commit before marking complete and preserves unrelated staging", async (): Promise<void> => {
    const root = await mkdtemp(join(tmpdir(), "dismissal-recovery-"));
    try {
      const { git, marker, migrate } = await recovery(root);
      await expect(migrate()).rejects.toThrow();
      expect(await Bun.file(marker).exists()).toBe(false);
      await rm(join(root, "pre-commit"));
      await migrate();
      await migrate();
      expect({
        complete: await Bun.file(marker).exists(),
        ...readCommit(git),
      }).toStrictEqual({
        complete: true,
        committed: newLine,
        pending: "other",
        count: "1",
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
