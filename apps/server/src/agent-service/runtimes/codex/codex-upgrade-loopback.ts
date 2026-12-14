// Disposable synthetic isolated homes and local 127.0.0.1 loopback server for Codex upgrade verification.
import {
  access,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readlink,
  realpath,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { cliEnv } from "../../../core/cli-env";
import { WINDOWS } from "../../../core/platform";
import { mainCodexHome } from "./codex-sessions";

const PRIVATE_DIR_MODE = 0o700;
const EXPECTED_INPUT_TOKENS = 10;
const EXPECTED_OUTPUT_TOKENS = 5;
const EXPECTED_TOTAL_TOKENS = 15;
const WINDOWS_DRIVE_ROOT_RE = /^[A-Za-z]:\\/u;
const TRAILING_BACKSLASH_RE = /\\+$/u;
const DEFAULT_WINDOWS_ROOT = "C:\\Windows";
const OWNER_SYNTHETIC_TOKEN = "synthetic-owner-upgrade-token";
const SECOND_SYNTHETIC_TOKEN = "synthetic-second-upgrade-token";
const OWNER_AGENTS_SENTINEL = "LIFE_UPGRADE_OWNER_AGENTS_SENTINEL";
const BLOCKED_PROXY_URL = "http://127.0.0.1:1";
const NO_PROXY_LOOPBACK = "127.0.0.1,localhost";
const OFFLINE_CONFIG_ARGS: string[] = [
  "-c",
  "check_for_update_on_startup=false",
  "-c",
  "analytics.enabled=false",
  "-c",
  "features.plugins=false",
  "-c",
  "features.apps=false",
  "-c",
  "features.memories=false",
  "-c",
  'otel.exporter="none"',
  "-c",
  'otel.trace_exporter="none"',
  "-c",
  'otel.metrics_exporter="none"',
];

interface UpgradeFixture {
  fakeUserHome: string;
  linkedMainHome: string;
  ownerHome: string;
  parentDir: string;
  root: string;
  secondHome: string;
  workspace: string;
}

interface LoopbackCapture {
  authHeaders: string[];
  bodies: string[];
  port: number;
  reset: () => void;
  stop: () => void;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const objOf = (entries: [string, unknown][]): Record<string, unknown> =>
  Object.fromEntries(entries);

const isPresent = async (target: string): Promise<boolean> => {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
};

const windowsSystemRootOf = (
  env: Record<string, string | undefined>
): string => {
  const raw = (
    env.SystemRoot ??
    env.SYSTEMROOT ??
    env.windir ??
    env.WINDIR ??
    ""
  ).replace(TRAILING_BACKSLASH_RE, "");
  return WINDOWS_DRIVE_ROOT_RE.test(raw) ? raw : DEFAULT_WINDOWS_ROOT;
};

const upgradeBaseDirOf = (env: Record<string, string | undefined>): string =>
  WINDOWS
    ? join(
        env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
        "LifeCodexUpgrade"
      )
    : join(homedir(), "Library", "Caches", "LifeCodexUpgrade");

const PROXY_ENV_ENTRIES: [string, string][] = [
  ["ALL_PROXY", BLOCKED_PROXY_URL],
  ["HTTP_PROXY", BLOCKED_PROXY_URL],
  ["HTTPS_PROXY", BLOCKED_PROXY_URL],
  ["NO_PROXY", NO_PROXY_LOOPBACK],
  ["all_proxy", BLOCKED_PROXY_URL],
  ["http_proxy", BLOCKED_PROXY_URL],
  ["https_proxy", BLOCKED_PROXY_URL],
  ["no_proxy", NO_PROXY_LOOPBACK],
];

const isolatedEnvOf = (
  fixture: UpgradeFixture,
  codexHome: string
): Record<string, string> => {
  if (WINDOWS) {
    const sysRoot = windowsSystemRootOf(cliEnv());
    return Object.fromEntries([
      ...PROXY_ENV_ENTRIES,
      ["APPDATA", join(fixture.fakeUserHome, "AppData", "Roaming")],
      ["CODEX_HOME", codexHome],
      ["HOME", fixture.fakeUserHome],
      ["LOCALAPPDATA", join(fixture.fakeUserHome, "AppData", "Local")],
      ["NO_BROWSER", "1"],
      ["PATH", `${sysRoot}\\System32`],
      ["SystemRoot", sysRoot],
      ["USERPROFILE", fixture.fakeUserHome],
      ["WINDIR", sysRoot],
    ]);
  }
  return Object.fromEntries([
    ...PROXY_ENV_ENTRIES,
    ["CODEX_HOME", codexHome],
    ["HOME", fixture.fakeUserHome],
    ["NO_BROWSER", "1"],
    ["PATH", "/usr/bin:/bin"],
  ]);
};

const assertLinkedMainHome = async (fixture: UpgradeFixture): Promise<void> => {
  const [authStat, authTarget, sessStat, sessTarget, hasAgents, hasConfig] =
    await Promise.all([
      lstat(join(fixture.linkedMainHome, "auth.json")),
      readlink(join(fixture.linkedMainHome, "auth.json")),
      lstat(join(fixture.linkedMainHome, "sessions")),
      readlink(join(fixture.linkedMainHome, "sessions")),
      isPresent(join(fixture.linkedMainHome, "AGENTS.md")),
      isPresent(join(fixture.linkedMainHome, "config.toml")),
    ]);
  const isAuthOk =
    authStat.isSymbolicLink() &&
    authTarget === join(fixture.ownerHome, "auth.json");
  const isSessOk =
    sessStat.isSymbolicLink() &&
    sessTarget === join(fixture.ownerHome, "sessions");
  if (!(isAuthOk && isSessOk)) {
    throw new Error("Linked main Codex home lost auth.json or sessions link");
  }
  if (hasAgents || hasConfig) {
    throw new Error(
      "Linked main Codex home must exclude owner AGENTS.md and config.toml"
    );
  }
};

const seedUpgradeHomes = async (fixture: UpgradeFixture): Promise<void> => {
  await Promise.all([
    mkdir(fixture.ownerHome, { mode: PRIVATE_DIR_MODE, recursive: true }),
    mkdir(fixture.secondHome, { mode: PRIVATE_DIR_MODE, recursive: true }),
    mkdir(fixture.workspace, { mode: PRIVATE_DIR_MODE, recursive: true }),
  ]);
  await Promise.all([
    writeFile(
      join(fixture.ownerHome, "auth.json"),
      JSON.stringify(objOf([["OPENAI_API_KEY", OWNER_SYNTHETIC_TOKEN]]))
    ),
    writeFile(join(fixture.ownerHome, "AGENTS.md"), OWNER_AGENTS_SENTINEL),
    writeFile(
      join(fixture.ownerHome, "config.toml"),
      "# synthetic owner config\n"
    ),
    writeFile(
      join(fixture.secondHome, "auth.json"),
      JSON.stringify(objOf([["OPENAI_API_KEY", SECOND_SYNTHETIC_TOKEN]]))
    ),
  ]);
  await mainCodexHome(fixture.ownerHome, fixture.linkedMainHome);
  await assertLinkedMainHome(fixture);
};

const createUpgradeFixture = async (): Promise<UpgradeFixture> => {
  const parentDir = upgradeBaseDirOf(cliEnv());
  await mkdir(parentDir, { mode: PRIVATE_DIR_MODE, recursive: true });
  const rawRoot = await mkdtemp(join(parentDir, "run-"));
  await chmod(rawRoot, PRIVATE_DIR_MODE);
  const root = await realpath(rawRoot);
  const fakeUserHome = join(root, "user-home");
  const fixture: UpgradeFixture = {
    fakeUserHome,
    linkedMainHome: join(root, "codex-main"),
    ownerHome: join(fakeUserHome, ".codex"),
    parentDir,
    root,
    secondHome: join(root, "codex-second"),
    workspace: join(root, "workspace"),
  };
  await seedUpgradeHomes(fixture);
  return fixture;
};

const removeUpgradeFixture = async (fixture: UpgradeFixture): Promise<void> => {
  await rm(fixture.root, { force: true, recursive: true });
  try {
    await rmdir(fixture.parentDir);
  } catch {
    // Non-empty when another upgrade verification is active; leave sibling runs intact.
  }
};

const responseEventsFor = (
  id: string,
  reply: string
): Record<string, unknown>[] => [
  { response: { id, status: "in_progress" }, type: "response.created" },
  objOf([
    [
      "item",
      { content: [], id: `msg_${id}`, role: "assistant", type: "message" },
    ],
    ["output_index", 0],
    ["type", "response.output_item.added"],
  ]),
  objOf([
    ["content_index", 0],
    ["delta", reply],
    ["item_id", `msg_${id}`],
    ["output_index", 0],
    ["type", "response.output_text.delta"],
  ]),
  objOf([
    [
      "item",
      {
        content: [{ text: reply, type: "output_text" }],
        id: `msg_${id}`,
        role: "assistant",
        type: "message",
      },
    ],
    ["output_index", 0],
    ["type", "response.output_item.done"],
  ]),
  {
    response: {
      id,
      status: "completed",
      usage: objOf([
        ["input_tokens", EXPECTED_INPUT_TOKENS],
        ["output_tokens", EXPECTED_OUTPUT_TOKENS],
        ["total_tokens", EXPECTED_TOTAL_TOKENS],
      ]),
    },
    type: "response.completed",
  },
];

const emptyCompletedEvents = (id: string): Record<string, unknown>[] => [
  { response: { id, status: "in_progress" }, type: "response.created" },
  {
    response: {
      id,
      status: "completed",
      usage: objOf([
        ["input_tokens", 1],
        ["output_tokens", 0],
        ["total_tokens", 1],
      ]),
    },
    type: "response.completed",
  },
];

type TurnEmitter = (
  parsed: Record<string, unknown>,
  send: (ev: Record<string, unknown>) => void
) => void;

const handleLoopbackPost = async (
  req: Request,
  emitTurn: TurnEmitter
): Promise<Response> => {
  const raw: unknown = await req.json();
  const parsed = isRecord(raw) ? raw : {};
  const chunks: string[] = [];
  emitTurn(parsed, (ev: Record<string, unknown>): void => {
    chunks.push(`event: ${String(ev.type)}\ndata: ${JSON.stringify(ev)}\n\n`);
  });
  return new Response(chunks.join(""), {
    headers: { "content-type": "text/event-stream" },
  });
};

const createLoopbackEmitter = (bodies: string[]): TurnEmitter => {
  let turnIndex = 0;
  return (
    parsed: Record<string, unknown>,
    send: (ev: Record<string, unknown>) => void
  ): void => {
    bodies.push(JSON.stringify(parsed));
    if (parsed.generate === false) {
      for (const ev of emptyCompletedEvents("resp_warmup")) {
        send(ev);
      }
      return;
    }
    turnIndex += 1;
    for (const ev of responseEventsFor(
      `resp_${turnIndex}`,
      `upgrade-reply-${turnIndex}`
    )) {
      send(ev);
    }
  };
};

const handleLoopbackFetch = async (
  req: Request,
  srv: Bun.Server<undefined>,
  authHeaders: string[],
  emitTurn: TurnEmitter
): Promise<Response | undefined> => {
  const auth = req.headers.get("authorization");
  if (auth !== null && auth !== "") {
    authHeaders.push(auth);
  }
  const isWs = req.headers.get("upgrade")?.toLowerCase() === "websocket";
  if (isWs && srv.upgrade(req)) {
    return undefined;
  }
  const url = new URL(req.url);
  if (req.method === "POST" && url.pathname.includes("responses")) {
    return await handleLoopbackPost(req, emitTurn);
  }
  return Response.json({ models: [] });
};

const startUpgradeLoopback = (): LoopbackCapture => {
  const authHeaders: string[] = [];
  const bodies: string[] = [];
  const emitTurn = createLoopbackEmitter(bodies);
  const server = Bun.serve<undefined>({
    fetch: (
      req: Request,
      srv: Bun.Server<undefined>
    ): Promise<Response | undefined> =>
      handleLoopbackFetch(req, srv, authHeaders, emitTurn),
    hostname: "127.0.0.1",
    port: 0,
    websocket: {
      message(ws: Bun.ServerWebSocket<undefined>, raw: string | Buffer): void {
        const parsed: unknown = JSON.parse(String(raw));
        if (isRecord(parsed) && parsed.type === "response.create") {
          emitTurn(parsed, (ev: Record<string, unknown>): void => {
            ws.send(JSON.stringify(ev));
          });
        }
      },
    },
  });
  return {
    authHeaders,
    bodies,
    port: server.port ?? 0,
    reset: (): void => {
      authHeaders.length = 0;
      bodies.length = 0;
    },
    stop: (): void => {
      server.stop(true);
    },
  };
};

export type { LoopbackCapture, UpgradeFixture };
export {
  assertLinkedMainHome,
  createUpgradeFixture,
  isolatedEnvOf,
  isPresent,
  isRecord,
  OFFLINE_CONFIG_ARGS,
  OWNER_AGENTS_SENTINEL,
  OWNER_SYNTHETIC_TOKEN,
  objOf,
  removeUpgradeFixture,
  SECOND_SYNTHETIC_TOKEN,
  startUpgradeLoopback,
  windowsSystemRootOf,
};
