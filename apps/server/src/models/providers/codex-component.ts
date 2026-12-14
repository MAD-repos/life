import { lstat, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { DAY, realTime } from "../../core/clock";
import { isThere, readJson, writeJson } from "../../core/files";
import { IS_COMPILED_HELPER } from "../../core/helper-environment";
import { oneAtATimeAcross } from "../../core/lock";
import { LIFE_CODE_DIR } from "../../core/paths";
import { CODEX, isMac, MACHINE_DIR, WINDOWS } from "../../core/platform";
import { exec } from "../../core/proc";
import type { CodexResolveResult, StagedCodexBinary } from "./codex-binary";
import { compatibleCodexModels } from "./codex-catalog";
import {
  codexVersion,
  downloadCodex,
  latestCodexVersion,
} from "./codex-package";
import { readPublishedCodex, stageAndVerifyCodexBinary } from "./codex-trust";
import { whileCodexIsIdle } from "./codex-use";
import { verifyCodexBinary } from "./codex-verify";
import { requirePrivateStage, runWindowsCheck } from "./codex-windows-stage";

const CODEX_COMPONENT_ROOT = join(MACHINE_DIR, "codex-component");
const SHA = /^[a-f0-9]{64}$/u;
const release = z.object({
  version: codexVersion,
  sha256: z.string().regex(SHA),
});
const manifest = z.object({
  active: release,
  previous: release.optional(),
  checkedAt: z.number().optional(),
  blocked: codexVersion.optional(),
  model: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,120}$/u)
    .optional(),
});
type Manifest = z.infer<typeof manifest>;
const statePath = (root: string): string => join(root, "active.json");
const versions = (root: string): string => join(root, "versions");
const readState = (root: string): Manifest | undefined =>
  manifest.safeParse(readJson(statePath(root))).data;
const managedModelOf = (root = CODEX_COMPONENT_ROOT): string =>
  readState(root)?.model ??
  manifest.shape.model.safeParse(readJson(join(root, "removed.json"))).data ??
  "gpt-6.1-sol";
type AgentCheck = (candidate: string, previous?: string) => Promise<void>;
let verifyAgent: AgentCheck = () =>
  Promise.reject(new Error("Codex agent verification unavailable."));
const registerCodexCheck = (check: AgentCheck): void => {
  verifyAgent = check;
};

const resolveManagedCodex = async (
  root = CODEX_COMPONENT_ROOT
): Promise<CodexResolveResult> => {
  const state = readState(root);
  if (!(state || isThere(statePath(root)))) {
    return {
      ok: false,
      kind: "missing_cli",
      message: "Install Codex in Life settings.",
      rejections: [],
    };
  }
  if (state) {
    try {
      await checkDirectory(root);
      const binary = await readPublishedCodex(
        versions(root),
        state.active.sha256
      );
      if (readState(root)?.active.sha256 === state.active.sha256) {
        return { ok: true, binary, rejections: [] };
      }
    } catch {
      // A changed executable or folder must never fall through to PATH.
    }
  }
  return {
    ok: false,
    kind: "untrusted_cli",
    message: "Life could not verify Codex. Reinstall it in settings.",
    rejections: [],
  };
};

const requireIdle = async (root: string): Promise<void> => {
  const result = WINDOWS
    ? await runWindowsCheck(
        '$ErrorActionPreference="Stop"; $busy=Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($env:LIFE_VERIFY_PATH,[StringComparison]::OrdinalIgnoreCase) }; if ($busy) {exit 2}; "idle"',
        versions(root),
        Bun.env,
        exec
      )
    : await exec(["/bin/ps", "-axww", "-o", "comm="]);
  if (
    result.code !== 0 ||
    (WINDOWS
      ? result.stdout.trim() !== "idle"
      : result.stdout.includes(`${versions(root)}/`))
  ) {
    throw new Error("Codex is busy. Finish current sessions and retry.");
  }
};

const preflight = async (
  binary: StagedCodexBinary,
  {
    version,
    model,
    folder,
    previous,
  }: { version: string; model: string; folder: string; previous?: string }
): Promise<void> => {
  await checkVersion(binary, folder, version);
  if (
    !(await compatibleCodexModels(binary.stagedPath, [model])).includes(model)
  ) {
    throw new Error(
      `This Codex version cannot use the selected model ${model}.`
    );
  }
  const memory = await verifyCodexBinary(binary, {
    callerMode: "memory",
    model,
  });
  if (!memory.ok) {
    throw new Error(`Codex failed the memory isolation check for ${model}.`);
  }
  if (
    isMac &&
    !(
      await verifyCodexBinary(binary, {
        callerMode: "voice",
        model: "gpt-6.1-sol",
      })
    ).ok
  ) {
    throw new Error("Codex failed the voice isolation check.");
  }
  await verifyAgent(binary.stagedPath, previous);
};

const PRIVATE_MODE = 0o700;
const checkDirectory = async (dir: string): Promise<void> => {
  if (WINDOWS) {
    await requirePrivateStage(dir);
    return;
  }
  const info = await lstat(dir);
  const permissions = 0o1000;
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    info.mode % permissions !== PRIVATE_MODE
  ) {
    throw new Error("Unsafe Codex component directory.");
  }
};
const locked = async <T>(root: string, run: () => Promise<T>): Promise<T> => {
  await mkdir(root, { recursive: true, mode: 0o700 });
  await checkDirectory(root);
  return await oneAtATimeAcross(join(root, "install.lock"))(run);
};
const discard = async (path: string): Promise<void> =>
  await rm(path, { recursive: true, force: true });
const prune = async (dir: string, state: Manifest): Promise<void> => {
  if (!isThere(dir)) {
    return;
  }
  await checkDirectory(dir);
  const names = await readdir(dir);
  await Promise.all(
    names
      .filter(
        (name) =>
          SHA.test(name) &&
          name !== state.active.sha256 &&
          name !== state.previous?.sha256
      )
      .map((name) => discard(join(dir, name)))
  );
};
const shouldCheckDaily = (root: string, state?: Manifest): boolean => {
  const now = realTime();
  if (!state || now - (state.checkedAt ?? 0) < DAY) {
    return false;
  }
  writeJson(statePath(root), { ...state, checkedAt: now });
  return true;
};
const clearDownloads = async (root: string): Promise<void> => {
  const names = await readdir(root);
  await Promise.all(
    names
      .filter((name) => name.startsWith(".download-"))
      .map((name) => discard(join(root, name)))
  );
};
interface InstallOptions {
  check?: typeof preflight;
  confirm?: typeof readPublishedCodex;
  download?: (folder: string, version: string) => Promise<string>;
  idle?: typeof requireIdle;
  latest?: () => Promise<string>;
  root?: string;
  stage?: typeof stageAndVerifyCodexBinary;
}
const installCodex = async (
  mode: "install" | "update" | "daily",
  options: InstallOptions = {}
): Promise<string> => {
  const root = options.root ?? CODEX_COMPONENT_ROOT;
  if (mode === "daily" && !readState(root)) {
    return "";
  }
  return await locked(root, async () => {
    const state = readState(root);
    if (mode === "daily" && !shouldCheckDaily(root, state)) {
      return state?.active.version ?? "";
    }
    const current = await resolveManagedCodex(root);
    if (mode === "install" && current.ok && state) {
      return state.active.version;
    }
    const version = codexVersion.parse(
      await (options.latest ?? latestCodexVersion)()
    );
    if (state && shouldKeep(state, version, current.ok, mode === "daily")) {
      return state.active.version;
    }
    return await activate({ root, version, current, state, options });
  });
};
const shouldKeep = (
  state: Manifest,
  version: string,
  isVerified: boolean,
  isDaily: boolean
): boolean => {
  const comparison = Bun.semver.order(version, state.active.version);
  if (comparison < 0) {
    throw new Error("Refusing an older Codex download.");
  }
  return (
    (comparison === 0 && isVerified) || (isDaily && state.blocked === version)
  );
};
interface Upgrade {
  current: CodexResolveResult;
  options: InstallOptions;
  root: string;
  state?: Manifest;
  version: string;
}
const stageCandidate = async (
  { root, options, version }: Upgrade,
  folder: string
): Promise<StagedCodexBinary> => {
  if (isThere(versions(root))) {
    await checkDirectory(versions(root));
  }
  const source = await (options.download ?? downloadCodex)(folder, version);
  const stage = await (options.stage ?? stageAndVerifyCodexBinary)(source, {
    stagingRoot: versions(root),
  });
  if (!stage.ok) {
    throw new Error(
      `Could not verify the Codex publisher. ${stage.rejection.detail}`
    );
  }
  return stage.binary;
};
const checkCandidate = async (
  upgrade: Upgrade,
  folder: string
): Promise<StagedCodexBinary> => {
  const { state, current, version, options, root } = upgrade;
  const binary = await stageCandidate(upgrade, folder);
  try {
    await (options.check ?? preflight)(binary, {
      version,
      model: managedModelOf(root),
      folder,
      previous: current.ok ? current.binary.stagedPath : undefined,
    });
  } catch (error) {
    if (state) {
      writeJson(statePath(root), {
        ...state,
        blocked: version,
        checkedAt: realTime(),
      });
    }
    throw error;
  }
  return binary;
};
// Re-open through the same trust check a consumer uses. The switch gate still
// excludes readers, so a failed publication has never opened a real login home.
const confirmSelection = async (
  { root, options, state, version, current }: Upgrade,
  next: Manifest
): Promise<void> => {
  const confirm = options.confirm ?? readPublishedCodex;
  writeJson(statePath(root), next);
  try {
    await confirm(versions(root), next.active.sha256);
  } catch (error) {
    if (state && current.ok) {
      await confirm(versions(root), state.active.sha256);
      writeJson(statePath(root), {
        ...state,
        blocked: version,
        checkedAt: realTime(),
      });
    } else {
      await rm(statePath(root), { force: true });
    }
    throw error;
  }
};
const publishSelection = async (
  upgrade: Upgrade,
  binary: StagedCodexBinary
): Promise<string> => {
  const { root, state, options, current, version } = upgrade;
  if (state) {
    await (options.idle ?? requireIdle)(root);
  }
  const next: Manifest = {
    active: { version, sha256: binary.identity.sha256 },
    checkedAt: realTime(),
    model: managedModelOf(root),
    previous: current.ok ? state?.active : state?.previous,
  };
  await whileCodexIsIdle(root, () => confirmSelection(upgrade, next));
  await Promise.all([
    prune(versions(root), next),
    prune(join(root, "voice"), next),
  ]);
  return version;
};
const activate = async (upgrade: Upgrade): Promise<string> => {
  const { root } = upgrade;
  await clearDownloads(root);
  const folder = await mkdtemp(join(root, ".download-"));
  try {
    const binary = await checkCandidate(upgrade, folder);
    return await publishSelection(upgrade, binary);
  } finally {
    await discard(folder);
  }
};

const ensureManagedCodex = async (): Promise<string> => {
  await installCodex("install");
  const resolved = await resolveManagedCodex();
  if (!resolved.ok) {
    throw new Error(resolved.message);
  }
  return resolved.binary.stagedPath;
};
const updateManagedCodex = async (): Promise<string> =>
  await installCodex("update");
const removeManagedCodex = async (root = CODEX_COMPONENT_ROOT): Promise<void> =>
  await locked(root, async () => {
    await requireIdle(root);
    await whileCodexIsIdle(root, async () => {
      writeJson(join(root, "removed.json"), managedModelOf(root));
      await rm(statePath(root), { force: true });
    });
    await clearDownloads(root);
    await discard(versions(root));
    await discard(join(root, "voice"));
  });
const chooseCodexModel = async (
  model: string,
  verify: () => Promise<string[]>
): Promise<void> =>
  await locked(CODEX_COMPONENT_ROOT, async () => {
    const state = readState(CODEX_COMPONENT_ROOT);
    if (!(state && (await verify()).includes(model))) {
      throw new Error(
        "This Codex model is unavailable. Refresh models and retry."
      );
    }
    writeJson(
      statePath(CODEX_COMPONENT_ROOT),
      manifest.parse({ ...state, model })
    );
  });

// Transition builds may still carry the previous CLI. Seed once for existing Life
// sign-ins only. A missing resource never triggers a download on startup.
const seedExistingCodex = async (): Promise<void> => {
  const root = CODEX_COMPONENT_ROOT;
  const source = join(LIFE_CODE_DIR, CODEX);
  if (
    !IS_COMPILED_HELPER ||
    isThere(statePath(root)) ||
    isThere(join(root, "removed.json")) ||
    !isThere(source)
  ) {
    return;
  }
  if (
    !(
      isThere(join(MACHINE_DIR, "codex", "auth.json")) ||
      isThere(join(MACHINE_DIR, "voice-quiet", "codex", "auth.json"))
    )
  ) {
    return;
  }
  await locked(root, async () => {
    if (isThere(statePath(root)) || isThere(join(root, "removed.json"))) {
      return;
    }
    const options: InstallOptions = { download: () => Promise.resolve(source) };
    await activate({
      root,
      options,
      current: await resolveManagedCodex(root),
      version: "0.162.1",
    });
  });
};

const checkVersion = async (
  binary: StagedCodexBinary,
  folder: string,
  version: string
): Promise<void> => {
  const result = await exec([binary.stagedPath, "--version"], {
    cwd: folder,
    env: Object.fromEntries([
      ["HOME", folder],
      ["CODEX_HOME", folder],
    ]),
    timeout: 10_000,
  });
  if (result.code !== 0 || result.stdout.trim() !== `codex-cli ${version}`) {
    throw new Error("Unexpected Codex version.");
  }
};

export {
  CODEX_COMPONENT_ROOT,
  chooseCodexModel,
  ensureManagedCodex,
  installCodex,
  managedModelOf,
  registerCodexCheck,
  removeManagedCodex,
  resolveManagedCodex,
  seedExistingCodex,
  updateManagedCodex,
};
