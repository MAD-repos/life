import { mkdir, mkdtemp, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { AGENT_SERVICE_ID } from "../../../core/life-names";
import { MACHINE_DIR } from "../../../core/platform";
import { TRACE_HEADER } from "../../../core/trace";
import { connectorReadsOf } from "../connector-reads";
import type { Agent } from "../contract";
import { PrePromptCancelled, READS_SERVER } from "../contract";
import type { CodexServer } from "./codex-server";
import { mainCodexHome } from "./codex-sessions";

// Codex pins inline thread overrides across reloads. Supply the two endpoints only
// during setup in this process's private home. Never use a shared or owner home.
const PRIVATE_FILE = 0o600;
const withMainTools = async <T>(
  home: string,
  tools: { key: string; traceId?: string; url: string },
  reads: string,
  setup: () => Promise<T>
): Promise<T> => {
  const bearer = JSON.stringify(`Bearer ${tools.key}`);
  const headerEntries = [
    `Authorization = ${bearer}`,
    ...(tools.traceId
      ? [`${JSON.stringify(TRACE_HEADER)} = ${JSON.stringify(tools.traceId)}`]
      : []),
  ].join(", ");
  const section = (name: string, url: string): string =>
    `[mcp_servers.${name}]\nurl = ${JSON.stringify(url)}\nhttp_headers = { ${headerEntries} }\n`;
  const path = join(home, "config.toml");
  const file = await open(path, "wx", PRIVATE_FILE);
  try {
    await file.writeFile(
      section(AGENT_SERVICE_ID, tools.url) + section(READS_SERVER, reads)
    );
    return await setup();
  } finally {
    await file.close().finally(() => rm(path, { force: true }));
  }
};

interface Spec {
  command: string[];
  env: Record<string, string>;
}
const mainServerSpec = async (
  spec: (home: string) => Promise<Spec>
): Promise<Spec & { mainHome: string; dispose: () => Promise<void> }> => {
  const root = join(MACHINE_DIR, "codex-main-runs");
  await mkdir(root, { mode: 0o700, recursive: true });
  const home = await mkdtemp(join(root, "ask-"));
  const dispose = (): Promise<void> =>
    rm(home, { force: true, recursive: true });
  try {
    await mainCodexHome(undefined, home);
    return { ...(await spec(home)), mainHome: home, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
};

const hasReloadedMainTools = async (
  server: CodexServer,
  home: string,
  ref: string,
  previous: Agent,
  next: Agent
): Promise<boolean> => {
  if (previous.hasTurnGrant?.() !== false || next.hasTurnGrant?.() !== true) {
    throw new PrePromptCancelled("turn credential unavailable");
  }
  if (server.canReload?.(ref) !== true) {
    return false;
  }
  const loaded = await server.request("thread/loaded/list", {});
  if (
    !Array.isArray(loaded.data) ||
    loaded.data.length !== 1 ||
    loaded.data[0] !== ref ||
    loaded.nextCursor ||
    !server.canReload(ref)
  ) {
    return false;
  }
  await withMainTools(
    home,
    next.agentToolConnection,
    connectorReadsOf(next).url,
    async () => {
      if (next.hasTurnGrant?.() !== true || server.canReload?.(ref) !== true) {
        throw new PrePromptCancelled("turn credential unavailable");
      }
      await server.request("config/mcpServer/reload");
    }
  );
  return server.canReload(ref);
};

export { hasReloadedMainTools, mainServerSpec, withMainTools };
