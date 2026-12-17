import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AGENT_SERVICE_ID } from "../../../core/life-names";
import { HOME } from "../../../core/platform";
import { isObject } from "../../../core/settings";
import { READS_SERVER } from "../contract";

const reserved = new Set(["life", AGENT_SERVICE_ID, READS_SERVER]);

export interface OwnerTools {
  servers?: Record<string, unknown>;
  skills?: Record<string, unknown>;
}

/** Full Ask Life threads only. Keep MCP restrictions and skill opt-outs. The
 * owner's Life connector, personal hooks, provider and policy stay separate. */
export const readOwnerTools: (source?: string) => Promise<OwnerTools> = async (
  source = join(HOME, ".codex")
): Promise<OwnerTools> => {
  let config: unknown;
  try {
    config = Bun.TOML.parse(
      await readFile(join(source, "config.toml"), "utf8")
    );
  } catch {
    // Parse errors may include secrets. Missing personal config is normal.
    return {};
  }
  if (!isObject(config)) {
    return {};
  }
  const servers = isObject(config.mcp_servers) ? config.mcp_servers : {};
  const ownerUrl = isObject(servers.life) ? servers.life.url : undefined;
  const entries = Object.entries(servers).filter(
    ([name, value]) =>
      !reserved.has(name.toLowerCase()) &&
      isObject(value) &&
      (typeof value.command === "string" || typeof value.url === "string") &&
      !(ownerUrl && value.url === ownerUrl)
  );
  return {
    ...(isObject(config.skills) ? { skills: config.skills } : {}),
    ...(entries.length > 0 ? { servers: Object.fromEntries(entries) } : {}),
  };
};
