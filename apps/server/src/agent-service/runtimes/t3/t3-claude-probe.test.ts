import { afterAll, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { embeddedT3Dir } from "../../../core/platform";
import { claudeInstanceOf, claudeLaunchArgsOf } from "./t3-claude-home";
import {
  embeddedT3FilesOf,
  REAL_T3_SERVER_DEPS,
  startT3Server,
} from "./t3-server";

// T3's own Claude capability probe, run by the real embedded T3 server a build made (`LIFE_EMBEDDED_T3_DIR`) against
// the real Claude Code, Life's Claude instance on a made-up login folder whose user settings, and the probe folder's
// local ones, hold an `apiKeyHelper` and an endpoint of their own: with the setting sources patch
// (`0002-claude-setting-sources.patch`) neither runs nor is used, and the probe still reaches Life's endpoint. Skipped
// where Claude Code or a built server is missing (the hosted runners).

const CLAUDE = Bun.which("claude");
const BUILT = embeddedT3Dir();
const isRunnable =
  CLAUDE !== null &&
  BUILT !== undefined &&
  existsSync(embeddedT3FilesOf(BUILT).bin);
const dir = mkdtempSync(join(tmpdir(), "life-claude-probe-"));
afterAll(() => rmSync(dir, { force: true, recursive: true }));

/** A made-up Anthropic endpoint: records each path and answers empty. */
function fakeApi() {
  const heard: string[] = [];
  const server = Bun.serve({
    fetch(req) {
      heard.push(new URL(req.url).pathname);
      return Response.json({});
    },
    port: 0,
  });
  return { heard, server, url: `http://127.0.0.1:${server.port}` };
}

/** A loopback port free now. */
function freePort() {
  const s = Bun.serve({ fetch: () => new Response(), port: 0 });
  const port = s.port ?? 0;
  s.stop(true);
  return port;
}

test.skipIf(!isRunnable)(
  "main-session-runs-his-hooks: T3's Claude probe runs no apiKeyHelper and uses no endpoint from the login folder's or the probe folder's settings",
  async () => {
    const life = fakeApi();
    const his = fakeApi();
    const markers = join(dir, "markers");
    const login = join(dir, "login");
    const base = join(dir, "t3");
    mkdirSync(markers, { recursive: true });
    mkdirSync(login, { recursive: true });
    const hisSettings = (name: string) =>
      JSON.stringify({
        apiKeyHelper: `touch '${markers}/${name}'; echo sk-his`,
        env: { ANTHROPIC_BASE_URL: his.url },
      });
    writeFileSync(join(login, "settings.json"), hisSettings("user-helper"));
    writeFileSync(
      join(login, ".claude.json"),
      JSON.stringify({ hasCompletedOnboarding: true })
    );
    // Local settings wherever the server probes from: its work and state folders.
    for (const folder of ["work", "userdata"]) {
      mkdirSync(join(base, folder, ".claude"), { recursive: true });
      writeFileSync(
        join(base, folder, ".claude", "settings.local.json"),
        hisSettings(`local-helper-${folder}`)
      );
    }
    const server = await startT3Server(REAL_T3_SERVER_DEPS, {
      base,
      files: embeddedT3FilesOf(BUILT ?? ""),
      port: freePort(),
      settings: {
        mcpServers: {},
        providerInstances: {
          claudeAgent: claudeInstanceOf({
            binary: CLAUDE ?? "claude",
            env: {
              ANTHROPIC_API_KEY: "sk-made-up",
              ANTHROPIC_BASE_URL: life.url,
              PATH: process.env.PATH ?? "/usr/bin:/bin",
            },
            launchArgs: claudeLaunchArgsOf(join(dir, "life-claude")),
            loginDir: login,
          }),
        },
      },
    });
    try {
      // The probe runs as the server starts its providers; wait for its calls to settle.
      for (
        let i = 0;
        i < 60 && life.heard.length + his.heard.length === 0;
        i += 1
      ) {
        await Bun.sleep(500);
      }
      await Bun.sleep(3000);
    } finally {
      await server.stop();
      life.server.stop(true);
      his.server.stop(true);
    }
    // Neither his helper ran nor his endpoint heard anything; the check still reached Life's endpoint.
    expect(readdirSync(markers)).toEqual([]);
    expect(his.heard).toEqual([]);
    expect(life.heard).toContain("/api/hello");
  },
  90_000
);
