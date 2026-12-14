import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentInRole } from "../../agent-service-reads/agent-service-read";
// biome-ignore lint/performance/noNamespaceImport: a test spies on its functions
import * as platform from "../../core/platform";
import { setSettings, settings } from "../../core/settings";
import { readMainBrief } from "../assignments/agent-packet";
import { register } from "../assignments/assignment-writes";
import { tellLiveLifeWork } from "../main-session/life-work-live";
import { askLife } from "../main-session/main-session";
import {
  askEntryOf,
  followEntry,
  openEntry,
} from "../main-session/thread-entries";
import { openAgentServiceStore } from "../store/agent-service-writes";
import {
  askedOf,
  callAgentToolOf,
  flush,
  setup,
} from "../test-support/test-agent-service";
import { delegateLifeChangeToT3, readLifeWork } from "./life-work";
import { readT3FinalReplies } from "./t3-seat";

const WORK = { core: "t-core", ui: "t-ui" };
const QUESTION = [
  "Fix the repeated answer in a new T3 thread?",
  "```life:question",
  JSON.stringify({ answers: ["Gemini", "Astra"] }),
  "```",
].join("\n");

const fakeT3 = async () => {
  const dir = await mkdtemp(join(tmpdir(), "life-work-"));
  const folder = join(dir, "life");
  await mkdir(folder);
  const bin = join(dir, "t3");
  const out = join(dir, "starts");
  await writeFile(
    bin,
    `#!/bin/sh
echo "$@" >> "${out}"
cat >> "${out}"
echo >> "${out}"
echo '{"threadId":"fresh"}'
`
  );
  await chmod(bin, 0o755);
  const t3 = { bin, store: join(dir, "statev2.sqlite") };
  const starts = () => (existsSync(out) ? readFileSync(out, "utf8") : "");
  return { dir, folder, starts, t3 };
};

const report = {
  brief: "Broken button",
  entry: 1,
  provider: "Gemini" as const,
  what: "Button fix",
};

test("life-work-once-across-restart: one fresh thread and automatic follow per report", async () => {
  const { folder, starts, t3 } = await fakeT3();
  const { agentService, path } = setup();
  const send = (service: typeof agentService) =>
    delegateLifeChangeToT3(service, report, WORK, { t3, folder });
  const both = await Promise.allSettled([
    send(agentService),
    send(agentService),
  ]);
  expect(both.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  const restarted = { ...agentService, db: openAgentServiceStore(path) };
  const first = await send(restarted);
  expect(first.thread).toBe("fresh");
  expect(starts().match(/thread start/gu)).toHaveLength(1);
  expect(starts()).toContain(
    `--branch life/${first.id} --provider antigravity --model gemini-4-neon`
  );
  expect(starts()).toContain("stay out of the code, tests, commits");
  expect(starts()).toContain(`Life ${first.id}: update`);
  expect(
    restarted.db.query("select id, entry, what from life_work_follow").all()
  ).toEqual([{ id: first.id, entry: 1, what: "Button fix" }]);
  await delegateLifeChangeToT3(
    restarted,
    { ...report, entry: 2, provider: "Astra" },
    WORK,
    { t3, folder }
  );
  expect(starts().match(/thread start/gu)).toHaveLength(2);
  expect(starts()).toContain("--provider codex --model gpt-6.3-astra");
});

test("no launch when off and no retry or follow after an unconfirmed launch", async () => {
  const { folder, starts, t3 } = await fakeT3();
  const { agentService } = setup();
  expect(readLifeWork(false)).toBeUndefined();
  expect(readMainBrief(false)).not.toContain("delegate_life_change_to_t3");
  await expect(
    delegateLifeChangeToT3(agentService, report, undefined, { t3, folder })
  ).rejects.toThrow("Life work is off");
  await expect(
    delegateLifeChangeToT3(agentService, report, WORK, {
      t3: { ...t3, bin: "/nonexistent/t3" },
      folder,
    })
  ).rejects.toThrow("did not confirm");
  await expect(
    delegateLifeChangeToT3(agentService, report, WORK, { t3, folder })
  ).rejects.toThrow("did not confirm");
  expect(starts()).toBe("");
  expect(
    agentService.db.query("select id from life_work_follow").all()
  ).toEqual([]);
});

const recordT3Runs = (store: Database, id: string): void => {
  store.exec(`create table orchestration_v2_projection_runs (thread_id text, run_id text, ordinal integer, status text);
            create table orchestration_v2_projection_messages (thread_id text, run_id text, role text, created_at integer, streaming integer, payload_json text);
            insert into orchestration_v2_projection_runs values ('fresh','fix',1,'running'),('fresh','later',2,'completed');`);
  const add = store.query(
    "insert into orchestration_v2_projection_messages values ('fresh',?,'assistant',?,0,?)"
  );
  add.run("fix", 1, JSON.stringify({ text: `Life ${id}: ready` }));
  add.run("later", 1, JSON.stringify({ text: `Life ${id}: update` }));
  add.run("later", 2, JSON.stringify({ text: "Later answer" }));
};

test("card-title-not-his-words: only his choice after a question launches the original report through the main tool", async () => {
  const { dir, starts, t3 } = await fakeT3();
  const was = settings();
  const path = process.env.PATH;
  process.env.PATH = `${dir}:${path}`;
  const own = spyOn(platform, "isOwnLife").mockReturnValue(true);
  setSettings({
    agentService: { lifeWork: WORK, runtimes: {} },
    reposFolder: dir,
  });
  try {
    const t = setup();
    t.agentService.runtimes = { pi: t.fake.runtime };
    const { db } = t.agentService;
    const worker = register(t.agentService, {
      brief: "Test brief",
      runtime: "pi",
    });
    const earlier = openEntry(db, { words: "Earlier report" });
    const first = askLife(
      t.agentService,
      {
        key: "report",
        words: "About Rebuild this: Answers repeat",
        screen: {
          open: "dec_000000000001",
          tab: "thread",
          title: "Rebuild this",
        },
      },
      () => undefined
    );
    await flush();
    const firstRef = t.fake.said.shift()?.ref ?? "";
    const detail = askLife(
      t.agentService,
      { words: "Only on Tuesdays." },
      () => undefined
    );
    await flush();
    t.fake.hear(firstRef, { kind: "words", text: QUESTION });
    t.fake.exit(firstRef);
    await Promise.all([first, detail]);
    const entry = askEntryOf(db, "report")?.id;
    expect(
      followEntry(db, earlier, { refs: [], text: "Fixed: Earlier report." })
    ).toBeNumber();

    await askedOf(
      t,
      {
        words: "About Gemini: Astra",
        screen: { tab: "thread", title: "Gemini", open: "dec_000000000002" },
      },
      async (ref) => {
        const main = agentInRole(db, "main")?.id ?? "";
        const call = (agent: string, said: string) =>
          callAgentToolOf(t, agent, "delegate_life_change_to_t3", {
            said,
            what: "Repeated answer",
          });
        expect(readMainBrief()).toContain('{"answers":["Gemini","Astra"]}');
        expect(await call(main, "Gemini")).toContain("must be his own words");
        expect(await call(worker, "Astra")).toContain("not found");
        expect(starts()).toBe("");
        expect(await call(main, "Astra")).toContain("fresh");
        expect(await call(main, "Astra")).toContain("fresh");
        expect(starts().match(/thread start/gu)).toHaveLength(1);
        expect(starts()).toContain('"report":"Answers repeat"');
        expect(starts()).toContain("dec_000000000001");
        expect(starts()).toContain("Only on Tuesdays.");
        expect(starts()).toContain("--provider codex");
        expect(db.query("select entry from life_work_follow").get()).toEqual({
          entry,
        });
        const follow = db
          .query<{ id: string }, []>("select id from life_work_follow")
          .get();
        const store = new Database(t3.store);
        try {
          recordT3Runs(store, follow?.id ?? "");
          const poll = (): Promise<void> =>
            tellLiveLifeWork(t.agentService, (thread) =>
              readT3FinalReplies(thread, t3)
            );
          await poll();
          const replies = (): unknown[] =>
            db
              .query("select answer from thread_entry where follows = ?")
              .all(entry ?? 0);
          expect(replies()).toStrictEqual([]);
          store.run(
            "update orchestration_v2_projection_runs set status = 'completed' where run_id = 'fix'"
          );
          await poll();
          await poll();
          expect(replies()).toStrictEqual([
            { answer: "Fixed: Repeated answer. No app update needed." },
          ]);
        } finally {
          store.close();
        }
        t.fake.hear(ref, { kind: "words", text: "Started Astra in T3." });
      }
    );
  } finally {
    own.mockRestore();
    process.env.PATH = path;
    setSettings({
      agentService: was.agentService ?? null,
      reposFolder: was.reposFolder ?? null,
    });
  }
});
