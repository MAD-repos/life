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
import { basename, join } from "node:path";
import {
  STORE_VERSION,
  storeVersionOf,
} from "../agent-service-reads/agent-service-shape";
import type { MigrationRoots } from "../core/final-migration-contract";
import { sha256Of } from "../core/hash";
import { releasePath, takeOwned } from "../core/lock";
import { filesUnder, linesIn, stage } from "../host/backups/export";
import {
  installNaming,
  upgradeInstallation,
} from "../host/backups/migration-install";
import {
  destination,
  fingerprint,
  service,
  snapshot,
} from "../host/backups/migration-snapshot";
import { restore } from "../host/backups/restore";
import { LEDGER } from "../memory/store/memory-paths";
import { convertInstallation } from "./convert-installation";
import { OLD_DB } from "./naming-migration-state";
import { fixture } from "./test-support/installation-fixture";
import { B1_HIST_TEXT, buildV0Snapshot } from "./test-support/restore-snapshot";

const correctionFile = "data/memory/corrections.jsonl";
const historicalDismissal = JSON.stringify({
  at: "2026-01-01T00:00:00Z",
  kind: "decision-dismissed",
  ref: "dec_000000000001",
  schemaVersion: 1,
});
const runningGateway = async (): Promise<
  AsyncDisposable & { root: string; path: string; token: string }
> => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "helper-setup-")));
  await upgradeInstallation(root, convertInstallation);
  await mkdir(join(root, "data/memory"), { recursive: true });
  await mkdir(join(root, "state"), { recursive: true });
  await writeFile(
    join(root, correctionFile),
    historicalDismissal.replace("decision-dismissed", "owner-request-dismissed")
  );
  const path = join(root, "gateway.lock");
  const token = takeOwned(path);
  if (token === null) {
    throw new Error("Missing gateway lock");
  }
  return {
    root,
    path,
    token,
    [Symbol.asyncDispose]: (): Promise<void> =>
      rm(root, { force: true, recursive: true }),
  };
};
describe("helper startup", (): void => {
  it("request-vocabulary: a second helper with current corrections leaves the gateway running", async (): Promise<void> => {
    await using gateway = await runningGateway();
    const before = await fingerprint(gateway.root);
    await upgradeInstallation(gateway.root, convertInstallation);
    expect(await fingerprint(gateway.root)).toBe(before);
    await writeFile(join(gateway.root, correctionFile), historicalDismissal);
    await expect(
      upgradeInstallation(gateway.root, convertInstallation)
    ).rejects.toThrow("writer active");
    expect(releasePath(gateway.path, gateway.token)).toBe(true);
  });
});
describe("installation recovery", (): void => {
  it("request-vocabulary: fresh setup starts before lock directories exist", async (): Promise<void> => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "first-setup-")));
    try {
      const before = await fingerprint(root);
      await upgradeInstallation(root, convertInstallation);
      expect(await fingerprint(root)).toBe(before);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
  it("request-vocabulary: pre-anchor upgrades read converted evidence without changing the source", async (): Promise<void> => {
    await fixture(async (root): Promise<void> => {
      const { path } = await buildV0Snapshot(
        (prefix: string): Promise<string> => mkdtemp(join(root, prefix)),
        ["update turn set ended_at=started_at where ended_at is null"]
      );
      await rename(path, join(root, service, OLD_DB));
      await writeFile(join(root, "data/memory/matter-log.jsonl"), B1_HIST_TEXT);
      await writeFile(join(root, correctionFile), historicalDismissal);
      await installNaming(root, convertInstallation);
      expect(versionOf(root)).toBe(STORE_VERSION);
      expect(await readFile(join(root, correctionFile), "utf8")).toBe(
        historicalDismissal
      );
    });
  });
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
  for (const path of [
    "migration.lock",
    "state/settings.lock",
    "desk.lock",
    "agent-service.lock",
    "gateway.lock",
    "watch.lock",
    "chat-sync.lock",
    "data/.nightly.lock",
    "data/.nightly.lock.night.lock",
  ]) {
    it(`refuses ${path} without releasing another writer or changing files`, async (): Promise<void> => {
      await fixture(async (root): Promise<void> => {
        const lock = join(root, path);
        const token = takeOwned(lock);
        if (token === null) {
          throw new Error("Missing fixture lock");
        }
        const initial = await fingerprint(root);
        await expect(installNaming(root, convertInstallation)).rejects.toThrow(
          "writer active"
        );
        expect(await fingerprint(root)).toBe(initial);
        expect(releasePath(lock, token)).toBe(true);
      });
    });
  }
  it("a concurrent launch cannot recover the active transaction", async (): Promise<void> => {
    await fixture(async (root): Promise<void> => {
      await installNaming(root, {
        ...convertInstallation,
        convert: async (
          source: MigrationRoots,
          target: MigrationRoots
        ): Promise<void> => {
          const before = await fingerprint(root);
          await expect(
            installNaming(root, convertInstallation)
          ).rejects.toThrow("writer active");
          expect(await fingerprint(root)).toBe(before);
          await convertInstallation.convert(source, target);
        },
      });
      expect(versionOf(root)).toBe(STORE_VERSION);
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
  it("rehomes prior internal notes and agent folder while keeping external folders", async (): Promise<void> => {
    await fixture(async (root): Promise<void> => {
      const state = join(root, "new", "state");
      await restore(
        await exported(root),
        {
          state,
          data: join(root, "new/data"),
          archive: join(root, "new/archive"),
        },
        convertInstallation
      );
      const folder = join(state, "agent-service/agents/worker");
      const notes = join(folder, "NOTES.md");
      using db = new Database(
        join(state, "agent-service/agent-service.sqlite"),
        { readonly: true }
      );
      expect(
        db.query("select folder from agent order by id").values()
      ).toStrictEqual([["/external/worker"], [folder]]);
      expect(
        db.query("select notes_path from assignment").values()
      ).toStrictEqual([[notes]]);
      expect(await readFile(notes, "utf8")).toBe("before");
      await writeFile(notes, "after");
      expect(await readFile(notes, "utf8")).toBe("after");
    });
  });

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
        restore(dir, to, {
          ...convertInstallation,
          convert: (): Promise<void> => {
            throw new Error("conversion stopped");
          },
        })
      ).rejects.toThrow("conversion stopped");
      expect(await fingerprint(to.state)).toBe("absent");
      await restore(dir, to, convertInstallation);
      expect(await readFile(join(root, "target", correctionFile), "utf8")).toBe(
        historicalDismissal.replace(
          "decision-dismissed",
          "owner-request-dismissed"
        )
      );
      expect(versionOf(join(root, "target"))).toBe(STORE_VERSION);
      expect(await fingerprint(dir)).toBe(before);
    });
  });
});
const isReplaced = (path: string): boolean =>
  path === correctionFile || path.startsWith("state/");
const exported = async (root: string): Promise<string> => {
  const dir = join(root, "export");
  const archive = join(root, "archive");
  await archiveFixture(archive);
  const m = await stage(dir, archive);
  await rm(join(dir, "state"), { recursive: true, force: true });
  await Promise.all([
    seedNotes(root),
    writeFile(join(dir, correctionFile), historicalDismissal),
  ]);
  await rename(join(root, "state"), join(dir, "state"));
  const files = await Promise.all(
    filesUnder(dir)
      .filter(isReplaced)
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
      files: [...m.files.filter((file) => !isReplaced(file.path)), ...files],
      counts: {
        ...m.counts,
        lines: linesIn(join(dir, "data")),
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

const seedNotes = async (root: string): Promise<void> => {
  const dir = join(root, service);
  await rm(join(dir, "worktrees"), { recursive: true });
  await mkdir(join(dir, "agents/worker"), { recursive: true });
  await writeFile(join(dir, "agents/worker/NOTES.md"), "before");
  using db = new Database(join(dir, "desk.sqlite"));
  db.run(
    "insert into agent(id,brief,runtime,folder,status,created_at) values ('worker','','claude','/old/state/desk/agents/worker','ended','01'),('outside','','claude','/external/worker','ended','01');insert into assignment(id,agent_id,opened_at,closed_at,opened_by,notes_path) values('a','worker','01','02','owner','/old/state/desk/agents/worker/NOTES.md')"
  );
};

describe("unchanged filenames on upgrade", (): void => {
  const seeds: Record<string, (dir: string) => Promise<void> | void> = {
    ledger: (dir: string) =>
      writeFile(
        join(dir, "data/memory", basename(LEDGER)),
        `${JSON.stringify({ after: { agent: "desk", note: "example" }, at: "2026-02-01T00:00:00Z", id: "entry_000000000001", kind: "ask", result: "ok", schemaVersion: 1, target: "agent", via: "watch", why: "owner request" })}\n`
      ),
    chat: (dir: string): void => {
      using db = new Database(join(dir, "state/chat-changes.sqlite"), {
        create: true,
      });
      db.run(
        "create table network_reach (source text primary key,state text not null,why text,reads integer);insert into network_reach(source,state) values('whatsapp','ok')"
      );
    },
    spending: (dir: string) =>
      writeFile(
        join(dir, "state/spending/2026-12-10.json"),
        JSON.stringify({ byProvider: [{ basis: "billed", reported: false }] })
      ),
  };
  for (const [name, populate] of Object.entries(seeds)) {
    it(`detects ${name} alone and converts exactly once`, async (): Promise<void> => {
      const root = await realpath(await mkdtemp(join(tmpdir(), "unchanged-")));
      try {
        const side = await seedOnly(root, populate);
        expect(await convertInstallation.isPrior(side)).toBe(true);
        await installNaming(root, convertInstallation);
        expect(await convertInstallation.isPrior(side)).toBe(false);
        const before = await fingerprint(root);
        await installNaming(root, convertInstallation);
        expect(await fingerprint(root)).toBe(before);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  }
});

const seedOnly = async (
  root: string,
  populate: (root: string) => Promise<void> | void
): Promise<{ data: string; state: string }> => {
  const side = { state: join(root, "state"), data: join(root, "data") };
  await mkdir(join(side.data, "memory"), { recursive: true });
  await mkdir(join(side.state, "spending"), { recursive: true });
  await populate(root);
  return side;
};

describe("private SQLite snapshots", (): void => {
  it("naming-wal-copy: committed WAL rows survive and original sidecars stay unchanged", async (): Promise<void> => {
    await fixture(async (root): Promise<void> => {
      const file = join(root, service, `${basename(service)}.sqlite`);
      using writer = new Database(file);
      expect(await isRowOnlyInWal(writer, file)).toBe(true);
      const before = await fingerprint(join(root, "state"));
      const staged = await stageCopy(root);
      expect(await fingerprint(join(root, "state"))).toBe(before);
      expect(
        await Promise.all(
          ["-wal", "-shm", "-journal"].map((suffix) =>
            Bun.file(staged + suffix).exists()
          )
        )
      ).not.toContain(true);
      using db = new Database(staged, { readonly: true });
      expect(db.query("select id from agent").values()).toStrictEqual([
        ["latest"],
      ]);
    });
  });
  it("naming-wal-copy: stale shared memory on a closed database stays out of the copy", async (): Promise<void> => {
    await fixture(async (root): Promise<void> => {
      const index = join(root, service, `${basename(service)}.sqlite-shm`);
      await writeFile(index, "stale index");
      const staged = await stageCopy(root);
      expect(await Bun.file(`${staged}-shm`).exists()).toBe(false);
      expect(await readFile(index, "utf8")).toBe("stale index");
    });
  });
});
const stageCopy = async (root: string): Promise<string> => {
  const work = join(root, "work");
  await snapshot(
    { data: join(root, "data"), state: join(root, "state") },
    work,
    convertInstallation
  );
  return join(work, "stage", destination, "agent-service.sqlite");
};
const isRowOnlyInWal = async (
  writer: Database,
  file: string
): Promise<boolean> => {
  writer.run(
    "pragma journal_mode=wal; pragma wal_autocheckpoint=0; pragma wal_checkpoint(truncate)"
  );
  const main = await sha256Of(file);
  writer.run(
    "insert into agent(id,brief,runtime,folder,status,created_at) values ('latest','','claude','/external','ended','01')"
  );
  return (await sha256Of(file)) === main;
};
