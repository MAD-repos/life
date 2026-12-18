import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { sha256Hex, sha256Of } from "@life/server/src/core/hash";
import { LIFE_CODE_DIR } from "@life/server/src/core/paths";
import { cachedDownload } from "@life/server/src/core/pinned";
import { execOk } from "@life/server/src/core/proc";
import { parseScriptArgs } from "../shared/script-cli";
import type { EmbeddedT3Pin } from "./embedded-t3-pin";
import {
  archiveProblems,
  buildHostOf,
  EMBEDDED_T3_PATCHES,
  EMBEDDED_T3_PIN,
  patchProblems,
  pinProblems,
  refuseUnlessDigest,
  treeDigestOf,
  upstreamPackageJson,
  upstreamProblems,
} from "./embedded-t3-pin";

// The embedded T3 server's build from its pin (`embedded-t3-pin.ts`), in staging outside Life's tree; it fails closed.
// It fetches the pinned source archive, Node and pnpm (each checked against its sha256), unpacks the source into a
// fresh staging folder, checks the lockfile, applies the pinned patches in order (each whole or the build stops), installs
// the server package's dependencies from the frozen lock, builds only that package (`pnpm --filter t3 build:bundle`)
// and writes `dist/`, upstream's licences and a build record into `<out>`, which appears only when everything passed.
// Nothing launches it here, and Life.app doesn't carry it yet.
// `bun scripts/packaging/embedded-t3-build.ts [--root <folder>] [--out <folder>]`.

/** What the build keeps between runs: verified downloads and pnpm's content-addressed store. */
const DEFAULT_ROOT = join(
  homedir(),
  "Library",
  "Caches",
  "app.life.build",
  "embedded-t3"
);
const INSTALL_TIMEOUT = 1_800_000;
const BUILD_TIMEOUT = 900_000;
const TOOL_TIMEOUT = 300_000;

/** Every regular file under `dir`, with its path from `dir` and its sha256. */
async function filesOf(dir: string) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = entries.filter((e) => e.isFile());
  return Promise.all(
    files.map(async (e) => {
      const file = join(e.parentPath, e.name);
      return { path: relative(dir, file), sha256: await sha256Of(file) };
    })
  );
}

const isInside = (child: string, parent: string) =>
  child === parent || child.startsWith(parent + sep);

/** Staging is never Life's tree or a developer's T3 checkout. */
async function refuseStagingIn(root: string) {
  const real = existsSync(root) ? await realpath(root) : resolve(root);
  for (const forbidden of [LIFE_CODE_DIR, join(homedir(), "Work", "t3code")]) {
    if (isInside(real, forbidden)) {
      throw new Error(`staging ${real} is inside ${forbidden}`);
    }
  }
}

const fail = (problems: string[]) => {
  if (problems.length > 0) {
    throw new Error(`embedded T3 build refused:\n  ${problems.join("\n  ")}`);
  }
};

interface BuildOptions {
  out: string;
  patchesDir?: string;
  root?: string;
}

/** `pin`'s production revision built into `out` (see the file's header); returns the build record. */
export async function buildEmbeddedT3(pin: EmbeddedT3Pin, o: BuildOptions) {
  fail(pinProblems(pin));
  const root = resolve(o.root ?? DEFAULT_ROOT);
  const out = resolve(o.out);
  await refuseStagingIn(root);
  await refuseStagingIn(out);
  const host = buildHostOf(process.platform, process.arch);
  const rev = pin.production;
  const downloads = join(root, "downloads");
  const stage = join(root, `stage-${rev.commit}`);
  const src = join(stage, "src");
  const tools = join(stage, "tools");
  await rm(stage, { force: true, recursive: true });
  await mkdir(src, { recursive: true });
  await mkdir(join(tools, "node"), { recursive: true });
  await mkdir(join(tools, "pnpm"), { recursive: true });
  await mkdir(join(stage, "home"), { recursive: true });
  try {
    // `cachedDownload` keeps a file only once its sha256 matches; a cached one is checked again here.
    const [archive, nodeArchive, pnpmArchive] = await Promise.all([
      cachedDownload(rev.source, downloads),
      cachedDownload(pin.node.binaries[host], downloads),
      cachedDownload(pin.packageManager.binaries[host], downloads),
    ]);
    refuseUnlessDigest(
      "source archive",
      rev.source.sha256,
      await sha256Of(archive)
    );
    refuseUnlessDigest(
      "node",
      pin.node.binaries[host].sha256,
      await sha256Of(nodeArchive)
    );
    refuseUnlessDigest(
      "pnpm",
      pin.packageManager.binaries[host].sha256,
      await sha256Of(pnpmArchive)
    );

    const listing = await execOk(["tar", "-tzf", archive], {
      timeout: TOOL_TIMEOUT,
    });
    fail(archiveProblems(listing.split("\n").filter(Boolean), rev.commit));
    await execOk(
      ["tar", "-xzf", archive, "-C", src, "--strip-components", "1"],
      { timeout: TOOL_TIMEOUT }
    );
    await execOk(
      [
        "tar",
        "-xzf",
        nodeArchive,
        "-C",
        join(tools, "node"),
        "--strip-components",
        "1",
      ],
      { timeout: TOOL_TIMEOUT }
    );
    await execOk(
      [
        "tar",
        "-xzf",
        pnpmArchive,
        "-C",
        join(tools, "pnpm"),
        "--strip-components",
        "1",
      ],
      { timeout: TOOL_TIMEOUT }
    );

    const readJson = async (file: string) =>
      upstreamPackageJson.parse(await Bun.file(join(src, file)).json());
    fail(
      upstreamProblems(
        pin,
        await readJson("package.json"),
        await readJson("apps/server/package.json")
      )
    );

    const patchesDir = o.patchesDir ?? EMBEDDED_T3_PATCHES;
    const onDisk = existsSync(patchesDir)
      ? await Promise.all(
          (await readdir(patchesDir)).map(async (file) => ({
            file,
            sha256: await sha256Of(join(patchesDir, file)),
          }))
        )
      : [];
    fail(patchProblems(pin.patches, onDisk));
    // `git apply` is all or nothing per patch; the ceiling keeps it from finding a repository above staging.
    const gitEnv = {
      GIT_CEILING_DIRECTORIES: stage,
      HOME: join(stage, "home"),
      PATH: "/usr/bin:/bin",
    };
    for (const p of pin.patches) {
      const file = join(patchesDir, p.file);
      // biome-ignore lint/performance/noAwaitInLoops: patches apply in order
      await execOk(["git", "apply", "--check", file], {
        cwd: src,
        env: gitEnv,
      }).catch((e: Error) => {
        throw new Error(`patch ${p.file} does not apply: ${e.message}`);
      });
      await execOk(["git", "apply", file], { cwd: src, env: gitEnv });
    }
    refuseUnlessDigest(
      "pnpm-lock.yaml",
      rev.lockfileSha256,
      await sha256Of(join(src, "pnpm-lock.yaml"))
    );

    // Only the pinned tools on the PATH, in a home of staging's own: no developer config, token or global store.
    const env = {
      CI: "1",
      HOME: join(stage, "home"),
      PATH: `${join(tools, "node", "bin")}:/usr/bin:/bin`,
    };
    const pnpm = join(tools, "pnpm", "pnpm");
    const nodeVersion = (
      await execOk([join(tools, "node", "bin", "node"), "--version"], { env })
    ).trim();
    const pnpmVersion = (await execOk([pnpm, "--version"], { env })).trim();
    fail([
      ...(nodeVersion === `v${pin.node.version}`
        ? []
        : [`node reports ${nodeVersion}`]),
      ...(pnpmVersion === pin.packageManager.version
        ? []
        : [`pnpm reports ${pnpmVersion}`]),
    ]);
    const filter = pin.server.packageName;
    const install = [
      ...[pnpm, "install", "--frozen-lockfile", "--filter", `${filter}...`],
      ...["--store-dir", join(root, "pnpm-store")],
      "--config.manage-package-manager-versions=false",
    ];
    const build = [pnpm, "--filter", filter, pin.server.buildScript];
    await execOk(install, { cwd: src, env, timeout: INSTALL_TIMEOUT });
    await execOk(build, { cwd: src, env, timeout: BUILD_TIMEOUT });

    const partial = `${out}.partial`;
    await rm(partial, { force: true, recursive: true });
    await mkdir(dirname(partial), { recursive: true });
    await cp(join(src, "apps", "server", "dist"), join(partial, "dist"), {
      recursive: true,
    });
    await cp(
      join(src, "apps", "server", "package.json"),
      join(partial, "package.json")
    );
    await cp(join(src, "LICENSE"), join(partial, "LICENSE"));
    if (existsSync(join(src, "third-party-licenses"))) {
      await cp(
        join(src, "third-party-licenses"),
        join(partial, "third-party-licenses"),
        { recursive: true }
      );
    }
    const dist = await filesOf(join(partial, "dist"));
    const record = {
      artifact: {
        bin: pin.server.bin,
        binSha256: await sha256Of(join(partial, pin.server.bin)),
        distFiles: dist.length,
        distSha256: treeDigestOf(dist, sha256Hex),
        licenses: (await filesOf(partial))
          .filter((f) => !f.path.startsWith(`dist${sep}`))
          .sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path))),
      },
      // Paths in the record are staging-relative: it names no machine.
      commands: [install, build].map((c) =>
        c.slice(1).map((arg) => arg.replace(root, "<root>"))
      ),
      host,
      node: { ...pin.node.binaries[host], version: pin.node.version },
      packageManager: {
        ...pin.packageManager.binaries[host],
        name: pin.packageManager.name,
        version: pin.packageManager.version,
      },
      patches: pin.patches,
      revision: rev,
      upstream: pin.upstream,
    };
    await writeFile(
      join(partial, "build-record.json"),
      `${JSON.stringify(record, null, 2)}\n`
    );
    await rm(out, { force: true, recursive: true });
    await rename(partial, out);
    return record;
  } finally {
    await rm(stage, { force: true, recursive: true });
  }
}

if (import.meta.main) {
  const { values } = parseScriptArgs({
    options: { out: { type: "string" }, root: { type: "string" } },
    usage:
      "usage: bun scripts/packaging/embedded-t3-build.ts [--root <staging folder>] [--out <folder>]",
  });
  const root = values.root ?? DEFAULT_ROOT;
  const record = await buildEmbeddedT3(EMBEDDED_T3_PIN, {
    out: values.out ?? join(root, "out", EMBEDDED_T3_PIN.production.commit),
    root,
  });
  process.stdout.write(`${JSON.stringify(record.artifact, null, 2)}\n`);
}
