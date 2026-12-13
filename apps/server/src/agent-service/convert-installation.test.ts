import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  STORE_VERSION,
  storeVersionOf,
} from "../agent-service-reads/agent-service-shape";
import { sha256Of } from "../core/hash";
import { releasePath, takeOwned } from "../core/lock";
import { filesUnder, stage } from "../host/backups/export";
import { installNaming } from "../host/backups/migration-install";
import {
  changes,
  destination,
  fingerprint,
  service,
} from "../host/backups/migration-snapshot";
import { restore } from "../host/backups/restore";
import { convertInstallation } from "./convert-installation";
import { V5_SCHEMA } from "./store/migration-source-schema";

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
describe("naming-installation", (): void => {
  const count: number = changes.length * 2 + 1;
  for (let stop = 1; stop <= count; stop += 1) {
    it(`naming-installation: interrupted switch restores bytes and Git pointer at ${stop}`, async (): Promise<void> => {
      await fixture(async (root): Promise<void> => {
        const initial = await fingerprint(root);
        let step = 0;
        const interrupt = (): void => {
          step += 1;
          if (step === stop) {
            throw new Error("interruption");
          }
        };
        await expect(
          installNaming(root, convertInstallation, interrupt)
        ).rejects.toThrow("interruption");
        expect(await fingerprint(root)).toBe(initial);
      });
    });
  }
});
describe("installation recovery", (): void => {
  it("upgrades once and can recover after process loss before publication", async (): Promise<void> => {
    await fixture(async (root): Promise<void> => {
      await installNaming(root, convertInstallation);
      const published = await fingerprint(root);
      await installNaming(root, convertInstallation);
      expect(await fingerprint(root)).toBe(published);
      expect(
        await readFile(join(root, "repo/.git/worktrees/sample/gitdir"), "utf8")
      ).toBe(`${join(root, destination)}/worktrees/sample/.git\n`);
      expect(
        JSON.parse(await readFile(join(root, "state/settings.json"), "utf8"))
      ).toStrictEqual({
        agentService: { off: true },
        connector: { off: true },
      });
      expect(versionOf(root)).toBe(STORE_VERSION);
    });
  });
  it("restores the original snapshot on restart before publication", async (): Promise<void> => {
    await fixture(async (root): Promise<void> => {
      const initial = await fingerprint(root);
      await installNaming(root, convertInstallation);
      await rename(
        join(root, "naming-backup"),
        join(root, "naming-in-progress")
      );
      await expect(installNaming(root, convertInstallation)).rejects.toThrow(
        "Recovered"
      );
      expect(await fingerprint(root)).toBe(initial);
    });
  });
});
describe("upgrade guards", (): void => {
  it("refuses active writers before publication", async (): Promise<void> => {
    await fixture(async (root): Promise<void> => {
      const lock = join(root, "watch.lock");
      const token = takeOwned(lock);
      if (token === null) {
        throw new Error("Missing fixture lock");
      }
      await expect(installNaming(root, convertInstallation)).rejects.toThrow(
        "writer active"
      );
      releasePath(lock, token);
    });
  });
  it("rejects linked files and mixed names", async (): Promise<void> => {
    await fixture(async (root): Promise<void> => {
      await mkdir(join(root, destination));
      await expect(installNaming(root, convertInstallation)).rejects.toThrow(
        "content changed"
      );
      await rm(join(root, destination), { recursive: true });
      await symlink(join(root, "data"), join(root, service, "link"));
      await expect(installNaming(root, convertInstallation)).rejects.toThrow(
        "Unsafe migration entry"
      );
    });
  });
});
const versionOf = (root: string): number => {
  using db = new Database(join(root, destination, "agent-service.sqlite"), {
    readonly: true,
  });
  return storeVersionOf(db);
};

describe("restore naming", (): void => {
  it("converts verified files before publishing the restore", async (): Promise<void> => {
    await fixture(async (root): Promise<void> => {
      const dir = await exported(root);
      const to = {
        archive: join(root, "target/archive"),
        state: join(root, "target/state"),
        data: join(root, "target/data"),
      };
      const before = await fingerprint(dir);
      await expect(
        restore(dir, to, (): Promise<void> => {
          throw new Error("conversion stopped");
        })
      ).rejects.toThrow("conversion stopped");
      expect(await fingerprint(to.state)).toBe("absent");
      await restore(dir, to, convertInstallation);
      expect(versionOf(join(root, "target"))).toBe(STORE_VERSION);
      expect(await fingerprint(dir)).toBe(before);
    });
  });
});
const exported = async (root: string): Promise<string> => {
  const dir = join(root, "export");
  const archive = join(root, "archive");
  await archiveFixture(archive);
  const m = await stage(dir, archive);
  await rm(join(dir, "state"), { recursive: true, force: true });
  await rm(join(root, service, "worktrees"), { recursive: true });
  await rename(join(root, "state"), join(dir, "state"));
  const files = await Promise.all(
    filesUnder(dir)
      .filter((path) => path.startsWith("state/"))
      .map(async (path) => ({
        path,
        mtime: 0,
        size: 0,
        sha256: await sha256Of(join(dir, path)),
      }))
  );
  await writeFile(
    join(dir, "manifest.json"),
    JSON.stringify({
      ...m,
      files: [
        ...m.files.filter((file) => !file.path.startsWith("state/")),
        ...files,
      ],
      counts: {
        ...m.counts,
        rows: Object.fromEntries(
          Object.entries(m.counts.rows).filter(([path]) =>
            path.startsWith("archive/")
          )
        ),
      },
    })
  );
  return dir;
};

const archiveFixture = async (archive: string): Promise<void> => {
  await mkdir(archive);
  using db = new Database(join(archive, "whatsapp.sqlite"), { create: true });
  db.run(
    "create table messages(id text);insert into messages values ('sample')"
  );
};
