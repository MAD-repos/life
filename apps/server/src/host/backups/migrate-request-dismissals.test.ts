import { describe, expect, test as it } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateRequestDismissals } from "./migrate-request-dismissals";

const oldLine =
  '{"schemaVersion":1,"at":"2026-01-01T00:00:00Z","kind":"decision-dismissed","ref":"dec_000000000001","note":"decision-dismissed"}';
const newLine = oldLine.replace(
  "decision-dismissed",
  "owner-request-dismissed"
);
const fixture = async (): Promise<
  AsyncDisposable & {
    data: string;
    path: string;
    run: () => Promise<void>;
    saved: string;
  }
> => {
  const data = await mkdtemp(join(tmpdir(), "dismissals-"));
  await mkdir(join(data, "memory"));
  const path = join(data, "memory", "corrections.jsonl");
  const saved = join(data, "saved");
  return {
    data,
    path,
    run: (): Promise<void> => migrateRequestDismissals(data, saved),
    saved: join(saved, "corrections.jsonl"),
    [Symbol.asyncDispose]: (): Promise<void> =>
      rm(data, { recursive: true, force: true }),
  };
};

describe("request-vocabulary", () => {
  it("request-vocabulary: retry after publication preserves correction bytes, order and references", async () => {
    await using f = await fixture();
    const before = [oldLine, "", newLine].join("\r\n");
    await writeFile(f.path, before);
    await f.run();
    await f.run();
    expect(await readFile(f.saved, "utf8")).toBe(before);
    expect(await readFile(f.path, "utf8")).toBe(
      [newLine, "", newLine].join("\r\n")
    );
    await writeFile(f.path, `${before}\n${oldLine}`);
    await expect(f.run()).rejects.toThrow("changed");
    expect(await readFile(f.path, "utf8")).toBe(`${before}\n${oldLine}`);
  });
  it("request-vocabulary: refuse invalid records and linked files before publishing", async () => {
    await using f = await fixture();
    const bad = `${oldLine}\n{"kind":"decision-dismissed"}`;
    await writeFile(f.path, bad);
    await expect(f.run()).rejects.toThrow();
    expect(await readFile(f.path, "utf8")).toBe(bad);
    await rm(f.path);
    await symlink(f.data, f.path);
    await expect(f.run()).rejects.toThrow("Invalid correction file");
  });
});
