import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { cliEnv } from "../../core/cli-env";
import { HOME, isOwnLife } from "../../core/platform";
import { exec, execOk, readProgram } from "../../core/proc";
import { settings } from "../../core/settings";

// The coding seat in T3 Code (plan step 7, #2040): the one place Life runs T3's `t3` CLI and reads its store (`life-work.ts`
// and `t3-thread.ts` go through it). A matter's agent may hand its
// coding step to one T3 thread, through the `t3` CLI of his own T3 install, and Life follows that thread by reading it.
// Privacy: the brief (the goal, the repo, the acceptance condition and the references the agent gives) goes to the
// local T3 server, and from there to the provider his T3 runs that thread on; off when `agentService.t3Seat` is unset.
// Who wrote a message (his typing vs. Life's sends) is on no T3 interface Life can call: it is read from T3's own store,
// read-only, and any change to that store's shape turns the seat off (`readT3Block`), never a guess from the text.

/** T3's store (`T3CODE_HOME`, else `~/.t3`): read-only, for authorship and completed replies. */
const T3_STORE = join(
  process.env.T3CODE_HOME ?? join(HOME, ".t3"),
  "userdata",
  "statev2.sqlite"
);

/** His own messages in a thread (typed in T3's app, web or phone), never a message the CLI sent: the latest one's time. */
const OWNER_TYPED_AT =
  "select max(created_at) as at from orchestration_v2_projection_messages where thread_id = ? and role = 'user' and json_extract(payload_json, '$.createdBy') = 'user'";

/** Where Life reaches T3: its CLI, its store and his seat (none: off); a test points them at fakes. */
export interface T3 {
  bin: string;
  seat?: Seat;
  store: string;
}

/** His T3 seat (`agentService.t3Seat`), read afresh: set or unset without a restart of the agent service's polls. Never a second Life's: his T3 is his. */
export const readT3Seat = (isOwn = isOwnLife()) =>
  isOwn ? settings().agentService?.t3Seat : undefined;

export const t3Of = (): T3 => ({
  bin: readProgram("t3"),
  seat: readT3Seat(),
  store: T3_STORE,
});

/** A T3 thread as Life follows it: none when T3 no longer knows it. */
export interface T3Thread {
  link: string;
  /** When he last typed in it himself (T3's app, web or phone); null: never. */
  ownerTypedAt: string | null;
  pullRequests: { number: number; state: string; url: string }[];
  /** It waits on an answer to a question or an approval. */
  question: boolean;
  /** Its agent's last words, as data. */
  reply: string | null;
  /** T3's id of its latest run: each new run is a new thing to follow. */
  run: string | null;
  /** T3's run status: `running`, `completed`, `failed`, … */
  status: string;
}

/** T3's answer on a thread it no longer knows (deleted, or never its). */
const GONE = /is no longer available/;

const run = (t: T3, args: string[], stdin?: string) =>
  execOk([t.bin, ...args], { env: cliEnv(), stdin, timeout: 30_000 });

function readT3Values(
  t: T3,
  sql: string,
  thread: string
): (string | undefined)[] {
  const db = new Database(`file:${t.store}?mode=ro`, { readonly: true });
  try {
    return db
      .query(sql)
      .values(thread)
      .map(([value]) => (typeof value === "string" ? value : undefined));
  } finally {
    db.close();
  }
}

const readOwnerTypedAt = (t: T3, thread: string): string | null =>
  readT3Values(t, OWNER_TYPED_AT, thread)[0] ?? null;

/** The CLI shows only the latest run's status. A delivery may precede a later conversation. */
export const readT3FinalReplies = (
  thread: string,
  t: T3 = t3Of()
): (string | undefined)[] =>
  readT3Values(
    t,
    `select json_extract(m.payload_json, '$.text')
     from orchestration_v2_projection_runs r
     join orchestration_v2_projection_messages m on m.rowid = (
       select rowid from orchestration_v2_projection_messages
       where run_id = r.run_id and thread_id = r.thread_id and role = 'assistant'
       order by created_at desc, rowid desc limit 1)
     where r.thread_id = ? and r.status = 'completed' and m.streaming = 0
     order by r.ordinal desc`,
    thread
  );

/** Why the seat can't run now (no `t3`, its server not answering, its store not as read); none when it can. */
export async function readT3Block(t = t3Of()): Promise<string | undefined> {
  // Its server answers a thread it doesn't know with `GONE`; a missing CLI or server fails otherwise.
  const r = await exec([t.bin, "thread", "show", "life-probe", "--json"], {
    env: cliEnv(),
    timeout: 10_000,
  });
  if (!GONE.test(r.stderr)) {
    return `t3 does not answer: ${(r.stderr || String(r.code)).slice(-200)}`;
  }
  if (!existsSync(t.store)) {
    return `T3's store is not at ${t.store}`;
  }
  try {
    readOwnerTypedAt(t, "");
  } catch (e) {
    return `T3's store changed shape: ${(e as Error).message}`;
  }
  return undefined;
}

/** The seat's thread settings (`agentService.t3Seat`): T3's provider instance, model and model options. */
export interface Seat {
  model: string;
  options?: Record<string, string>;
  provider: string;
}

/** Starts a T3 thread in a new worktree of `folder`'s repo (branch `branch`, from `origin/HEAD`, else `HEAD`) with `brief`. */
export async function startT3Thread(
  t: T3,
  seat: Seat,
  folder: string,
  branch: string,
  brief: string,
  title?: string
) {
  const base =
    (
      await exec(["git", "rev-parse", "--verify", "--quiet", "origin/HEAD"], {
        cwd: folder,
      })
    ).code === 0
      ? "origin/HEAD"
      : "HEAD";
  const out = await run(
    t,
    [
      "thread",
      "start",
      folder,
      "-",
      ...(title === undefined ? [] : ["--title", title]),
      "--worktree",
      base,
      "--branch",
      branch,
      "--provider",
      seat.provider,
      "--model",
      seat.model,
      ...Object.entries(seat.options ?? {}).flatMap(([k, v]) => [
        "--option",
        `${k}=${v}`,
      ]),
      "--json",
    ],
    brief
  );
  const { threadId } = JSON.parse(out) as { threadId: string };
  return threadId;
}

/** Sends `message` to thread `thread`: a busy one gets it as its next turn. T3 never dedupes: call once per cause. */
export async function sendT3(t: T3, thread: string, message: string) {
  await run(t, ["thread", "send", thread, "-", "--json"], message);
}

interface Shown {
  messages: { role: string; text: string }[];
  thread: {
    archived: boolean;
    latestRunId: string | null;
    link: string;
    pendingRequestCount: number;
    pullRequests: { number: number; state: string; url: string }[];
    status: string;
  };
}

/** Thread `thread` as Life follows it; none when T3 no longer knows it or it is archived. */
export async function readT3Thread(
  t: T3,
  thread: string
): Promise<T3Thread | undefined> {
  const r = await exec(
    [t.bin, "thread", "show", thread, "--messages", "1", "--json"],
    { env: cliEnv(), timeout: 10_000 }
  );
  if (r.code !== 0) {
    if (GONE.test(r.stderr)) {
      return;
    }
    throw new Error(`t3 thread show: ${r.stderr.trim().slice(-300)}`);
  }
  const s = JSON.parse(r.stdout) as Shown;
  if (s.thread.archived) {
    return;
  }
  const last = s.messages.at(-1);
  return {
    link: s.thread.link,
    ownerTypedAt: readOwnerTypedAt(t, thread),
    pullRequests: s.thread.pullRequests.map(({ number, state, url }) => ({
      number,
      state,
      url,
    })),
    question: s.thread.pendingRequestCount > 0,
    reply: last?.role === "assistant" ? last.text : null,
    run: s.thread.latestRunId,
    status: s.thread.status,
  };
}
