import "../../test-data/only-in-tests";
import { Database } from "bun:sqlite";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { service } from "../../host/backups/migration-snapshot";
import { V5_SCHEMA } from "../store/migration-source-schema";

const fixture = async (run: (root: string) => Promise<void>): Promise<void> => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "install-")));
  try {
    await mkdir(join(root, "data/memory"), { recursive: true });
    await mkdir(join(root, service), { recursive: true });
    await writeFile(
      join(root, "state/settings.json"),
      JSON.stringify({ connector: false, desk: { off: true } })
    );
    await seed(root);
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};
const seed = async (root: string): Promise<void> => {
  const admin = join(root, "repo/.git/worktrees/sample");
  const folder = join(root, service, "worktrees/sample");
  await mkdir(admin, { recursive: true });
  await mkdir(folder, { recursive: true });
  await writeFile(join(admin, "commondir"), "../..\n");
  await writeFile(join(admin, "gitdir"), `${folder}/.git\n`);
  await writeFile(join(folder, ".git"), `gitdir: ${admin}\n`);
  using db = new Database(join(root, service, "desk.sqlite"), { create: true });
  db.run(`${V5_SCHEMA}; pragma user_version=5`);
};

export { fixture };
