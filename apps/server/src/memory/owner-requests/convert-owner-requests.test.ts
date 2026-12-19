import { expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convertOwnerRequests } from "./convert-owner-requests";

// The one-time conversion on a made-up file: two old inbox lines, an old `send-failed` without its cursor fields, a
// current one with them, and a withdrawal. Removed with its converter once run on his data.

const at = "2026-12-04T05:00:00.000Z";
const OLD = [
  { at, data: {}, decision: "daily-1", schemaVersion: 1, step: "asked" },
  { at, data: {}, decision: "daily-1", schemaVersion: 2, step: "done" },
];
const wrote = { at, by: "Kit", text: "on my way" };
const OLD_FAILED = {
  at,
  error: "not sent: someone wrote in Kit since this card was asked",
  id: "dec_00000000000a",
  kind: "send-failed",
  schemaVersion: 3,
  wrote,
};
const NEW_FAILED = {
  ...OLD_FAILED,
  wrote: { ...wrote, id: "m1", sameSecond: ["m2"] },
};
const WITHDRAWN = {
  at,
  id: "dec_00000000000b",
  kind: "withdrawn",
  schemaVersion: 3,
  why: "asked again",
};
const lineOf = (l: object) => `${JSON.stringify(l)}\n`;

const withFile = async (
  lines: object[],
  check: (f: { backupDir: string; file: string; text: string }) => Promise<void>
) => {
  const dir = await mkdtemp(join(tmpdir(), "life-convert-requests-"));
  try {
    await mkdir(join(dir, "memory"));
    const file = join(dir, "memory", "requests-for-owner.jsonl");
    const text = lines.map(lineOf).join("");
    await writeFile(file, text);
    await check({ backupDir: join(dir, "backup"), file, text });
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

test("drops old lines, fills old cursors, keeps current lines byte for byte, backs up first", async () => {
  await withFile(
    [...OLD, OLD_FAILED, NEW_FAILED, WITHDRAWN],
    async ({ backupDir, file, text }) => {
      const done = await convertOwnerRequests({
        backupDir,
        commit: false,
        file,
      });
      expect(done).toMatchObject({ dropped: 2, filled: 1, kept: 3 });
      expect(await readFile(file, "utf8")).toBe(
        [
          lineOf({
            ...OLD_FAILED,
            wrote: { id: null, sameSecond: [], ...wrote },
          }),
          lineOf(NEW_FAILED),
          lineOf(WITHDRAWN),
        ].join("")
      );
      const [backup] = await readdir(backupDir);
      expect(await readFile(join(backupDir, backup as string), "utf8")).toBe(
        text
      );
      // Run again: nothing left to do, nothing written.
      expect(
        await convertOwnerRequests({ backupDir, commit: false, file })
      ).toMatchObject({ dropped: 0, filled: 0, kept: 3 });
      expect(await readdir(backupDir)).toHaveLength(1);
    }
  );
});

test("a dry run writes nothing", async () => {
  await withFile([...OLD, OLD_FAILED], async ({ backupDir, file, text }) => {
    expect(
      await convertOwnerRequests({ backupDir, dryRun: true, file })
    ).toMatchObject({ dropped: 2, dryRun: true, filled: 1, kept: 1 });
    expect(await readFile(file, "utf8")).toBe(text);
  });
});

test("a current line it can't read stops it before anything is written", async () => {
  await withFile(
    [...OLD, { ...WITHDRAWN, why: "" }],
    async ({ backupDir, file, text }) => {
      await expect(
        convertOwnerRequests({ backupDir, commit: false, file })
      ).rejects.toThrow("line 3");
      expect(await readFile(file, "utf8")).toBe(text);
    }
  );
});
