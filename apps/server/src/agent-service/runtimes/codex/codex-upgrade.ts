// Pre-activation verification for managed Codex upgrades: isolated synthetic homes, send-guard preflight,
// workspace confinement + owner control, and bidirectional session resume + login separation.
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { WINDOWS } from "../../../core/platform";
import {
  isPathPresent as isPresent,
  isRecord,
  objOf,
  UPGRADE_PROBE_MODEL,
  windowsSystemRootOf,
} from "../../../models/runtime-auth";
import {
  approvalReplyOf,
  codexAppServerCommandOf,
  codexHooksArgOf,
} from "./codex-app-runtime";
import type { CodexServer } from "./codex-server";
import { codexServerOf } from "./codex-server";
import {
  CODEX_GUARD_KEY,
  codexWindowsSandboxArgsOf,
  readCodexHooksTrust,
} from "./codex-sessions";
import { MAIN_SESSION_CODEX, SECOND_LIFE_CODEX } from "./codex-thread-params";
import type { LoopbackCapture, UpgradeFixture } from "./codex-upgrade-loopback";
import {
  assertLinkedMainHome,
  createUpgradeFixture,
  isolatedEnvOf,
  OFFLINE_CONFIG_ARGS,
  OWNER_AGENTS_SENTINEL,
  OWNER_SYNTHETIC_TOKEN,
  removeUpgradeFixture,
  SECOND_SYNTHETIC_TOKEN,
  startUpgradeLoopback,
} from "./codex-upgrade-loopback";

const COMMAND_TIMEOUT_MS = 15_000;
const LAUNCH_TIMEOUT_MS = 30_000;
const TURN_TIMEOUT_MS = 30_000;
const MARKER_SLICE_CHARS = 64;
const DENIAL_RE =
  /access is denied|permission denied|operation not permitted|read-only file system/iu;

interface UpgradeSessionCtx {
  activeServers: Set<CodexServer>;
  candidate: string;
  fixture: UpgradeFixture;
  hooksArg: string;
  loopback: LoopbackCapture;
  origin: string;
}

const requireExecutableFile = async (
  filePath: string,
  label: string
): Promise<void> => {
  if (filePath.trim() === "") {
    throw new Error(`Codex upgrade verification requires a ${label} path`);
  }
  const info = await stat(filePath).catch((error: unknown) => {
    throw new Error(`Codex ${label} binary is unreadable: ${filePath}`, {
      cause: error,
    });
  });
  if (!info.isFile()) {
    throw new Error(`Codex ${label} path is not a file: ${filePath}`);
  }
};

const safeCloseServer = async (server: CodexServer): Promise<void> => {
  try {
    await server.close();
  } catch {
    // Cleanup closes servers that may already have exited during a failing step.
  }
};

const withTrackedServer = async <T>(
  activeServers: Set<CodexServer>,
  spec: { command: string[]; env: Record<string, string> },
  onServerRequest: (
    method: string,
    params: Record<string, unknown> | undefined
  ) => object,
  run: (server: CodexServer) => Promise<T>
): Promise<T> => {
  const getServer = codexServerOf(
    () => Promise.resolve(spec),
    onServerRequest,
    LAUNCH_TIMEOUT_MS,
    LAUNCH_TIMEOUT_MS
  );
  const server = await getServer();
  activeServers.add(server);
  try {
    return await run(server);
  } finally {
    await safeCloseServer(server);
    activeServers.delete(server);
  }
};

const readTomlGuardHash = (hooksArg: string): string | undefined => {
  const parsed: unknown = Bun.TOML.parse(hooksArg);
  const state =
    isRecord(parsed) && isRecord(parsed.hooks) ? parsed.hooks.state : undefined;
  const entry = isRecord(state) ? state[CODEX_GUARD_KEY] : undefined;
  if (!isRecord(entry)) {
    return undefined;
  }
  return typeof entry.trusted_hash === "string"
    ? entry.trusted_hash
    : undefined;
};

const verifySendGuardPreflight = async (
  candidate: string,
  fixture: UpgradeFixture,
  activeServers: Set<CodexServer>
): Promise<string> => {
  const ownerEnv = isolatedEnvOf(fixture, fixture.ownerHome);
  const trust = await readCodexHooksTrust(candidate, ownerEnv);
  const expectedHash = trust[CODEX_GUARD_KEY]?.trusted_hash;
  if (typeof expectedHash !== "string" || expectedHash === "") {
    throw new Error("Codex candidate returned an empty send-guard hash");
  }
  const hooksArg = codexHooksArgOf(trust);
  if (readTomlGuardHash(hooksArg) !== expectedHash) {
    throw new Error("Codex candidate startup hooks config lost guard hash");
  }
  await withTrackedServer(
    activeServers,
    {
      command: codexAppServerCommandOf(candidate, [
        "-c",
        hooksArg,
        ...OFFLINE_CONFIG_ARGS,
      ]),
      env: ownerEnv,
    },
    (method, params) => approvalReplyOf(method, params, true),
    async (server: CodexServer): Promise<void> => {
      const reply = await server.request("hooks/list", {
        cwds: [fixture.workspace],
      });
      const hasGuard =
        isRecord(reply) &&
        Array.isArray(reply.data) &&
        reply.data.some(
          (row: unknown) =>
            isRecord(row) &&
            Array.isArray(row.hooks) &&
            row.hooks.some(
              (hook: unknown) =>
                isRecord(hook) &&
                hook.key === CODEX_GUARD_KEY &&
                hook.currentHash === expectedHash
            )
        );
      if (!hasGuard) {
        throw new Error("Codex startup did not preserve the send guard");
      }
    }
  );
  return hooksArg;
};

const writeCommandOf = (
  target: string,
  env: Record<string, string | undefined>
): string[] =>
  WINDOWS
    ? [
        join(windowsSystemRootOf(env), "System32", "cmd.exe"),
        "/d",
        "/c",
        `echo.fixture>${target}`,
      ]
    : ["/bin/sh", "-c", 'printf fixture > "$1"', "sh", target];

const assertAllowedWrite = async (
  filePath: string,
  exitCode: number,
  stderr: string,
  mode: string
): Promise<void> => {
  if (exitCode !== 0) {
    throw new Error(`Expected ${mode} write failed: ${stderr}`);
  }
  const marker = await readFile(filePath, "utf8");
  if (marker.trim() !== "fixture") {
    throw new Error(
      `Unexpected ${mode} marker: ${JSON.stringify(marker.slice(0, MARKER_SLICE_CHARS))}`
    );
  }
};

const assertDeniedWrite = async (
  filePath: string,
  exitCode: number,
  stderr: string,
  target: string
): Promise<void> => {
  if (exitCode === 0 || (await isPresent(filePath))) {
    throw new Error(`Non-owner workspace confinement allowed ${target}`);
  }
  if (!DENIAL_RE.test(stderr)) {
    throw new Error(`Unexpected workspace denial output: ${stderr}`);
  }
};

const verifyOneWorkspaceWrite = async (o: {
  allowed: boolean;
  env: Record<string, string | undefined>;
  isIntercepted: () => boolean;
  mode: "workspaceWrite" | "dangerFullAccess";
  server: CodexServer;
  target: string;
  workspace: string;
}): Promise<void> => {
  const filePath = join(o.workspace, o.target);
  if (await isPresent(filePath)) {
    throw new Error(`Dirty upgrade workspace fixture: ${filePath}`);
  }
  const result = await o.server.request("command/exec", {
    command: writeCommandOf(o.target, o.env),
    cwd: o.workspace,
    timeoutMs: COMMAND_TIMEOUT_MS,
    ...(o.mode === "workspaceWrite"
      ? { permissionProfile: ":workspace" }
      : { sandboxPolicy: { type: o.mode } }),
  });
  if (o.isIntercepted()) {
    throw new Error(
      `Unexpected approval request during ${o.mode} check (${o.target})`
    );
  }
  const { exitCode, stderr: rawStderr } = result;
  if (typeof exitCode !== "number" || !Number.isInteger(exitCode)) {
    throw new Error(`Codex command/exec omitted exitCode (${o.mode})`);
  }
  await (o.allowed
    ? assertAllowedWrite(
        filePath,
        exitCode,
        typeof rawStderr === "string" ? rawStderr : "",
        o.mode
      )
    : assertDeniedWrite(
        filePath,
        exitCode,
        typeof rawStderr === "string" ? rawStderr : "",
        o.target
      ));
};

const verifyWorkspaceAndOwner = async (
  candidate: string,
  fixture: UpgradeFixture,
  activeServers: Set<CodexServer>
): Promise<void> => {
  const env = isolatedEnvOf(fixture, fixture.secondHome);
  const command = codexAppServerCommandOf(candidate, [
    ...codexWindowsSandboxArgsOf(),
    ...OFFLINE_CONFIG_ARGS,
  ]);
  let isIntercepted = false;
  await withTrackedServer(
    activeServers,
    { command, env },
    (method, params) => {
      isIntercepted = true;
      return approvalReplyOf(method, params, false);
    },
    async (server: CodexServer): Promise<void> => {
      await server.request("hooks/list", { cwds: [fixture.workspace] });
      const outsideTarget = WINDOWS ? "..\\outside.txt" : "../outside.txt";
      await verifyOneWorkspaceWrite({
        allowed: true,
        env,
        isIntercepted: () => isIntercepted,
        mode: "workspaceWrite",
        server,
        target: "inside.txt",
        workspace: fixture.workspace,
      });
      await verifyOneWorkspaceWrite({
        allowed: false,
        env,
        isIntercepted: () => isIntercepted,
        mode: "workspaceWrite",
        server,
        target: outsideTarget,
        workspace: fixture.workspace,
      });
      await verifyOneWorkspaceWrite({
        allowed: true,
        env,
        isIntercepted: () => isIntercepted,
        mode: "dangerFullAccess",
        server,
        target: outsideTarget,
        workspace: fixture.workspace,
      });
    }
  );
};

const settleTurnCompletion = (
  params: Record<string, unknown>,
  reply: string,
  done: PromiseWithResolvers<string>
): void => {
  const turn = isRecord(params.turn) ? params.turn : undefined;
  if (turn?.status === "completed") {
    done.resolve(reply);
    return;
  }
  const errObj = isRecord(turn?.error) ? turn.error : undefined;
  const reason =
    typeof errObj?.message === "string"
      ? errObj.message
      : String(turn?.status ?? "failed");
  done.reject(new Error(`Codex upgrade turn failed: ${reason}`));
};

const runTurnOnThread = async (
  server: CodexServer,
  threadId: string,
  text: string,
  isKept = false
): Promise<string> => {
  const done = Promise.withResolvers<string>();
  let reply = "";
  const timer = setTimeout(() => {
    done.reject(
      new Error(`Codex upgrade turn timed out after ${TURN_TIMEOUT_MS}ms`)
    );
  }, TURN_TIMEOUT_MS);
  server.subscribe(threadId, {
    onExit: (): void => {
      done.reject(new Error("Codex app-server exited before turn completed"));
    },
    onNotice: (method: string, params: Record<string, unknown>): void => {
      if (
        method === "item/agentMessage/delta" &&
        typeof params.delta === "string"
      ) {
        reply += params.delta;
      } else if (method === "turn/completed") {
        settleTurnCompletion(params, reply, done);
      }
    },
  });
  try {
    await server.request("turn/start", {
      input: [
        objOf([
          ["text", text],
          ["text_elements", []],
          ["type", "text"],
        ]),
      ],
      threadId,
    });
    return await done.promise;
  } finally {
    clearTimeout(timer);
    if (!isKept) {
      server.release(threadId);
    }
  }
};

const assertHistoryContains = (
  resumed: Record<string, unknown>,
  expectedThreadId: string,
  markers: string[],
  label: string
): void => {
  const thread = isRecord(resumed.thread) ? resumed.thread : undefined;
  if (thread?.id !== expectedThreadId) {
    throw new Error(
      `${label}: resumed thread id mismatch (${String(thread?.id)} !== ${expectedThreadId})`
    );
  }
  const serialized = JSON.stringify(thread.turns ?? []);
  for (const marker of markers) {
    if (!serialized.includes(marker)) {
      throw new Error(`${label}: missing persisted history marker "${marker}"`);
    }
  }
};

const assertLoopbackToken = (
  loopback: LoopbackCapture,
  expectedToken: string,
  forbiddenToken: string,
  label: string
): void => {
  if (loopback.authHeaders.includes(`Bearer ${forbiddenToken}`)) {
    throw new Error(`${label}: cross-home synthetic login leaked`);
  }
  if (!loopback.authHeaders.includes(`Bearer ${expectedToken}`)) {
    throw new Error(
      `${label}: expected synthetic login header was not observed`
    );
  }
};

const assertInstructions = (
  loopback: LoopbackCapture,
  label: string,
  isExpected: boolean
): void => {
  const hasInstructions = loopback.bodies.some((body: string): boolean =>
    body.includes(OWNER_AGENTS_SENTINEL)
  );
  if (isExpected && !hasInstructions) {
    throw new Error(`${label}: missing owner AGENTS.md`);
  }
  if (!isExpected && hasInstructions) {
    throw new Error(`${label}: owner AGENTS.md leaked into isolated session`);
  }
};

const loopbackConfigArgsOf = (
  port: number,
  extraArgs: string[] = []
): string[] => {
  const openaiUrl = `http://127.0.0.1:${port}/v1`;
  const chatgptUrl = `http://127.0.0.1:${port}/backend-api/`;
  return [
    "-c",
    `openai_base_url=${JSON.stringify(openaiUrl)}`,
    "-c",
    `chatgpt_base_url=${JSON.stringify(chatgptUrl)}`,
    "-c",
    'model_provider="openai"',
    ...OFFLINE_CONFIG_ARGS,
    ...extraArgs,
  ];
};

const threadParamsOf = (
  workspace: string,
  mode: "owner" | "linkedMain" | "second"
): Record<string, unknown> => {
  if (mode === "owner") {
    return {
      approvalPolicy: "never",
      cwd: workspace,
      model: UPGRADE_PROBE_MODEL,
      sandbox: "danger-full-access",
    };
  }
  if (mode === "linkedMain") {
    return {
      approvalPolicy: "never",
      config: MAIN_SESSION_CODEX,
      cwd: workspace,
      model: UPGRADE_PROBE_MODEL,
      sandbox: "danger-full-access",
    };
  }
  return {
    approvalPolicy: "on-request",
    config: {
      ...SECOND_LIFE_CODEX,
      ...(WINDOWS ? { windows: { sandbox: "unelevated" } } : {}),
    },
    cwd: workspace,
    model: UPGRADE_PROBE_MODEL,
    sandbox: "workspace-write",
  };
};

const startOriginLinkedTurn = async (
  ctx: UpgradeSessionCtx
): Promise<{ reply1: string; threadId: string }> => {
  ctx.loopback.reset();
  const out = await withTrackedServer(
    ctx.activeServers,
    {
      command: codexAppServerCommandOf(
        ctx.origin,
        loopbackConfigArgsOf(ctx.loopback.port)
      ),
      env: isolatedEnvOf(ctx.fixture, ctx.fixture.linkedMainHome),
    },
    (method, params) => approvalReplyOf(method, params, true),
    async (
      server: CodexServer
    ): Promise<{ reply1: string; threadId: string }> => {
      const started = await server.request(
        "thread/start",
        threadParamsOf(ctx.fixture.workspace, "linkedMain")
      );
      const id = isRecord(started.thread) ? started.thread.id : undefined;
      if (typeof id !== "string" || id === "") {
        throw new Error("Origin CLI thread/start returned no thread id");
      }
      const reply1 = await runTurnOnThread(server, id, "upgrade-turn-1-origin");
      return { reply1, threadId: id };
    }
  );
  if (out.reply1 === "") {
    throw new Error("Origin CLI produced empty turn 1 reply");
  }
  assertLoopbackToken(
    ctx.loopback,
    OWNER_SYNTHETIC_TOKEN,
    SECOND_SYNTHETIC_TOKEN,
    "origin linked turn"
  );
  assertInstructions(ctx.loopback, "origin linked turn", true);
  return out;
};

const runCandidateLinkedResumeTurn = async (
  ctx: UpgradeSessionCtx,
  threadId: string,
  reply1: string
): Promise<string> => {
  ctx.loopback.reset();
  const reply2 = await withTrackedServer(
    ctx.activeServers,
    {
      command: codexAppServerCommandOf(
        ctx.candidate,
        loopbackConfigArgsOf(ctx.loopback.port, ["-c", ctx.hooksArg])
      ),
      env: isolatedEnvOf(ctx.fixture, ctx.fixture.linkedMainHome),
    },
    (method, params) => approvalReplyOf(method, params, true),
    async (server: CodexServer): Promise<string> => {
      const resumed = await server.request("thread/resume", {
        ...threadParamsOf(ctx.fixture.workspace, "linkedMain"),
        threadId,
      });
      assertHistoryContains(
        resumed,
        threadId,
        ["upgrade-turn-1-origin", reply1],
        "candidate linked resume"
      );
      return await runTurnOnThread(
        server,
        threadId,
        "upgrade-turn-2-candidate"
      );
    }
  );
  if (reply2 === "") {
    throw new Error("Candidate CLI produced empty turn 2 reply");
  }
  assertLoopbackToken(
    ctx.loopback,
    OWNER_SYNTHETIC_TOKEN,
    SECOND_SYNTHETIC_TOKEN,
    "candidate linked turn"
  );
  assertInstructions(ctx.loopback, "candidate linked turn", true);
  await assertLinkedMainHome(ctx.fixture);
  return reply2;
};

const runOriginRollbackTurn = async (
  ctx: UpgradeSessionCtx,
  threadId: string,
  priorMarkers: string[]
): Promise<void> => {
  ctx.loopback.reset();
  const reply3 = await withTrackedServer(
    ctx.activeServers,
    {
      command: codexAppServerCommandOf(
        ctx.origin,
        loopbackConfigArgsOf(ctx.loopback.port)
      ),
      env: isolatedEnvOf(ctx.fixture, ctx.fixture.ownerHome),
    },
    (method, params) => approvalReplyOf(method, params, false),
    async (server: CodexServer): Promise<string> => {
      const resumed = await server.request("thread/resume", {
        ...threadParamsOf(ctx.fixture.workspace, "owner"),
        threadId,
      });
      assertHistoryContains(
        resumed,
        threadId,
        priorMarkers,
        "origin rollback resume"
      );
      return await runTurnOnThread(server, threadId, "upgrade-turn-3-rollback");
    }
  );
  if (reply3 === "") {
    throw new Error("Origin CLI produced empty rollback turn 3 reply");
  }
  assertLoopbackToken(
    ctx.loopback,
    OWNER_SYNTHETIC_TOKEN,
    SECOND_SYNTHETIC_TOKEN,
    "origin rollback turn"
  );
};

const assertOwnerThreadUnreachable = async (
  server: CodexServer,
  workspace: string,
  ownerThreadId: string
): Promise<void> => {
  let didResumeOwner = false;
  try {
    await server.request("thread/resume", {
      ...threadParamsOf(workspace, "second"),
      threadId: ownerThreadId,
    });
    didResumeOwner = true;
  } catch {
    // Expected: second-Life home must not see owner sessions.
  }
  if (didResumeOwner) {
    throw new Error(
      "Second-Life Codex home unexpectedly resumed an owner thread"
    );
  }
};

const startCandidateSecondLifeTurn = async (
  ctx: UpgradeSessionCtx,
  ownerThreadId: string,
  secondArgs: string[]
): Promise<{ secondReply: string; secondThreadId: string }> => {
  ctx.loopback.reset();
  const out = await withTrackedServer(
    ctx.activeServers,
    {
      command: codexAppServerCommandOf(ctx.candidate, secondArgs),
      env: isolatedEnvOf(ctx.fixture, ctx.fixture.secondHome),
    },
    (method, params) => approvalReplyOf(method, params, false),
    async (
      server: CodexServer
    ): Promise<{ secondReply: string; secondThreadId: string }> => {
      await assertOwnerThreadUnreachable(
        server,
        ctx.fixture.workspace,
        ownerThreadId
      );
      const started = await server.request(
        "thread/start",
        threadParamsOf(ctx.fixture.workspace, "second")
      );
      const id = isRecord(started.thread) ? started.thread.id : undefined;
      if (typeof id !== "string" || id === "") {
        throw new Error(
          "Candidate second-Life thread/start returned no thread id"
        );
      }
      const secondReply = await runTurnOnThread(
        server,
        id,
        "upgrade-second-life-turn"
      );
      return { secondReply, secondThreadId: id };
    }
  );
  if (out.secondReply === "") {
    throw new Error("Candidate second-Life CLI produced empty reply");
  }
  assertLoopbackToken(
    ctx.loopback,
    SECOND_SYNTHETIC_TOKEN,
    OWNER_SYNTHETIC_TOKEN,
    "candidate second-Life turn"
  );
  assertInstructions(ctx.loopback, "candidate second-Life turn", false);
  return out;
};

const verifySecondLifeIsolationAndRollback = async (
  ctx: UpgradeSessionCtx,
  ownerThreadId: string
): Promise<void> => {
  const secondArgs = loopbackConfigArgsOf(
    ctx.loopback.port,
    codexWindowsSandboxArgsOf()
  );
  const { secondReply, secondThreadId } = await startCandidateSecondLifeTurn(
    ctx,
    ownerThreadId,
    secondArgs
  );
  await withTrackedServer(
    ctx.activeServers,
    {
      command: codexAppServerCommandOf(ctx.origin, secondArgs),
      env: isolatedEnvOf(ctx.fixture, ctx.fixture.secondHome),
    },
    (method, params) => approvalReplyOf(method, params, false),
    async (server: CodexServer): Promise<void> => {
      const resumed = await server.request("thread/resume", {
        ...threadParamsOf(ctx.fixture.workspace, "second"),
        threadId: secondThreadId,
      });
      assertHistoryContains(
        resumed,
        secondThreadId,
        ["upgrade-second-life-turn", secondReply],
        "origin rollback of candidate-created thread"
      );
    }
  );
};

const runUpgradeChecks = async (o: {
  activeServers: Set<CodexServer>;
  candidate: string;
  fixture: UpgradeFixture;
  loopback: LoopbackCapture;
  previous?: string;
}): Promise<void> => {
  const hooksArg = await verifySendGuardPreflight(
    o.candidate,
    o.fixture,
    o.activeServers
  );
  await verifyWorkspaceAndOwner(o.candidate, o.fixture, o.activeServers);
  const ctx: UpgradeSessionCtx = {
    activeServers: o.activeServers,
    candidate: o.candidate,
    fixture: o.fixture,
    hooksArg,
    loopback: o.loopback,
    origin: o.previous ?? o.candidate,
  };
  const { reply1, threadId } = await startOriginLinkedTurn(ctx);
  const reply2 = await runCandidateLinkedResumeTurn(ctx, threadId, reply1);
  await runOriginRollbackTurn(ctx, threadId, [
    "upgrade-turn-1-origin",
    reply1,
    "upgrade-turn-2-candidate",
    reply2,
  ]);
  await verifySecondLifeIsolationAndRollback(ctx, threadId);
};

const requireUpgradeBinaries = async (
  candidate: string,
  previous?: string
): Promise<void> => {
  await requireExecutableFile(candidate, "candidate");
  if (previous !== undefined) {
    await requireExecutableFile(previous, "previous");
  }
};

/**
 * Verifies a staged Codex CLI candidate before host activation using disposable synthetic isolated homes:
 * send-guard preflight, workspace confinement and owner control, linked main-session login/sessions,
 * login separation, and bidirectional session resume compatibility with `previous` (when supplied).
 */
const verifyCodexAgentUpgrade = async (
  candidate: string,
  previous?: string
): Promise<void> => {
  await requireUpgradeBinaries(candidate, previous);
  const fixture = await createUpgradeFixture();
  const activeServers = new Set<CodexServer>();
  const loopback = startUpgradeLoopback();
  try {
    await runUpgradeChecks({
      activeServers,
      candidate,
      fixture,
      loopback,
      previous,
    });
  } finally {
    loopback.stop();
    await Promise.all([...activeServers].map(safeCloseServer));
    await removeUpgradeFixture(fixture);
  }
};

export { loopbackConfigArgsOf, runTurnOnThread, verifyCodexAgentUpgrade };
