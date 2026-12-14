import { spawn } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { clock } from "../../../core/clock";

// Life's launcher of a pi session he continues on his Mac (`continue_on_mac`), run in Terminal by the helper as bun
// (`pi-runtime.ts`'s `continueOnMac`): reads and deletes its launch file (Life's part of the run's environment, a
// secret), runs pi's own interface on the session with Life's extension (the send guard) in his Terminal's environment,
// and keeps a record (`open-session-records.ts`) while pi runs, so the agent service shows it open and holds its wakes; its status
// is what Life's extension last wrote (busy while pi works, `status`) and its quiet the latest of that and the
// session file's last write, so the agent service takes it back (SIGTERM, passed to pi) once he left it, never mid-run. The app
// bundles it alone (`scripts/packaging/helper.ts`): it imports only Life's clock.

/** What the agent service hands the launcher (`pi-runtime.ts`). */
export interface PiTerminalLaunch {
  /** Marker file written once pi has spawned so a short session closing between ticks still confirms the open. */
  ack?: string;
  command: string[];
  /** His Terminal's variables pi must not see (the engine's key: Life's own is in `env`). */
  drop: string[];
  entrypoint: string;
  env: Record<string, string>;
  /** The session's file: its last write is his last word or the agent's. */
  file: string;
  folder: string;
  records: string;
  ref: string;
  /** Where Life's extension writes pi's status (`{status, at}`, `PI_EXTENSION_ENV.status` in `env`), read into the record. */
  status: string;
}

/**
 * The launcher `pid`'s record of `launch`, begun at `startedAt`: pi's status as its extension last wrote it in
 * `statusFile` since then (`busy` from a run's start to its end, else `idle`), quiet since the latest of its start, that status
 * and the session file's last write.
 */
export function terminalRecordOf(
  launch: Pick<PiTerminalLaunch, "entrypoint" | "file" | "ref">,
  pid: number,
  startedAt: number,
  statusFile: string
) {
  let status = "idle";
  let statusUpdatedAt = startedAt;
  try {
    const s = JSON.parse(readFileSync(statusFile, "utf8"));
    const at = Number(s.at) || 0;
    // A status from before this run (a crashed one's left behind) says nothing of it.
    if (at >= startedAt) {
      status = s.status === "busy" ? "busy" : "idle";
      statusUpdatedAt = at;
    }
  } catch {
    // none written yet
  }
  try {
    statusUpdatedAt = Math.max(statusUpdatedAt, statSync(launch.file).mtimeMs);
  } catch {
    // not written yet
  }
  return {
    entrypoint: launch.entrypoint,
    pid,
    sessionId: launch.ref,
    startedAt,
    status,
    statusUpdatedAt,
  };
}

/** Minimal child process interface `runPiTerminalLaunch` wires up (matches `node:child_process.ChildProcess`). */
export interface PiTerminalChild {
  readonly kill: (signal?: NodeJS.Signals) => boolean;
  readonly on: (
    event: "exit",
    listener: (code: number | null) => void
  ) => unknown;
  readonly once: (event: "error" | "spawn", listener: () => void) => unknown;
}

/** Optional injection points so unit tests verify spawn/error/ack handling without spawning OS subprocesses. */
export interface PiTerminalDeps {
  readonly onExit?: (code: number) => void;
  readonly registerSignals?: boolean;
  readonly spawnChild?: (
    program: string,
    args: readonly string[],
    options: { cwd: string; env: NodeJS.ProcessEnv; stdio: "inherit" }
  ) => PiTerminalChild;
}

const wireSignals = (pi: PiTerminalChild): void => {
  // pi reads its keys raw; a signal still reaching the launcher must not leave pi running unrecorded.
  process.on("SIGINT", () => undefined);
  // The agent service takes it back once he left it (SIGTERM): pi ends, said in his window. His window closed (SIGHUP): pi ends.
  process.on("SIGTERM", () => {
    process.stdout.write("\nLife took it back: it continues there.\n");
    pi.kill("SIGTERM");
  });
  process.on("SIGHUP", () => pi.kill("SIGHUP"));
};

const prepareLaunchEnv = (launch: PiTerminalLaunch): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...launch.env };
  for (const k of launch.drop) {
    delete env[k];
  }
  mkdirSync(launch.records, { recursive: true });
  rmSync(launch.status, { force: true });
  return env;
};

const wirePiLifecycle = (
  pi: PiTerminalChild,
  launch: PiTerminalLaunch,
  startedAt: number,
  onExit?: (code: number) => void
): void => {
  const record = join(launch.records, `${process.pid}.json`);
  const write = (): void =>
    writeFileSync(
      record,
      JSON.stringify(
        terminalRecordOf(launch, process.pid, startedAt, launch.status)
      )
    );
  let timer: ReturnType<typeof setInterval> | undefined;
  const cleanup = (): void => {
    if (timer !== undefined) {
      clearInterval(timer);
    }
    rmSync(record, { force: true });
    rmSync(launch.status, { force: true });
  };
  const reportExit = (code: number): void => {
    if (onExit) {
      onExit(code);
    } else {
      process.exitCode = code;
    }
  };
  pi.once("spawn", (): void => {
    write();
    if (launch.ack !== undefined) {
      writeFileSync(launch.ack, String(startedAt));
    }
    timer = setInterval(write, 15_000);
  });
  pi.once("error", (): void => {
    cleanup();
    reportExit(1);
  });
  pi.on("exit", (code): void => {
    cleanup();
    if (onExit) {
      onExit(code ?? 0);
    } else {
      process.exit(code ?? 0);
    }
  });
};

/**
 * Reads and deletes the launch payload at `file`, spawns pi in `launch.folder`, and writes its open-session record and
 * optional durable `ack` marker only after the child emits `spawn` (never on ENOENT/failed launch).
 */
export const runPiTerminalLaunch = (
  file: string,
  deps: PiTerminalDeps = {}
): void => {
  const launch: PiTerminalLaunch = JSON.parse(readFileSync(file, "utf8"));
  rmSync(file, { force: true });
  const env = prepareLaunchEnv(launch);
  const startedAt = clock().getTime();
  const [program = "", ...args] = launch.command;
  const pi = (deps.spawnChild ?? spawn)(program, args, {
    cwd: launch.folder,
    env,
    stdio: "inherit",
  });
  if (deps.registerSignals !== false) {
    wireSignals(pi);
  }
  wirePiLifecycle(pi, launch, startedAt, deps.onExit);
};

if (import.meta.main) {
  runPiTerminalLaunch(process.argv[2] ?? "");
}
