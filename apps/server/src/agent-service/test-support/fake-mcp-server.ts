import "../../test-data/only-in-tests";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";

const STATUS_UNAUTHORIZED = 401;

interface FakeMcpHit {
  auth: string | undefined;
  path: string;
}

interface FakeMcpServer {
  port: number;
  seen: FakeMcpHit[];
  stop: () => Promise<void>;
}

/** Local HTTP MCP server enforcing an active per-turn bearer grant for runtime rotation tests. */
const fakeMcpServer = (
  getGrant: () => string,
  longPayload: string
): FakeMcpServer => {
  const seen: FakeMcpHit[] = [];
  const server = Bun.serve({
    fetch(req: Request): Response | Promise<Response> {
      const auth = req.headers.get("authorization") ?? undefined;
      const path = new URL(req.url).pathname;
      seen.push({ auth, path });
      const active = getGrant();
      if (active === "" || auth !== `Bearer ${active}`) {
        return new Response("Unauthorized", { status: STATUS_UNAUTHORIZED });
      }
      const mcp = new McpServer({ name: "pi-warm-test", version: "1.0.0" });
      mcp.registerTool(
        "ping_life",
        { description: "Return a long test payload." },
        () => ({
          content: [{ text: `${longPayload}:${active}`, type: "text" }],
        })
      );
      return createMcpHandler(() => mcp, {}).fetch(req);
    },
    hostname: "127.0.0.1",
    port: 0,
  });
  return {
    port: server.port ?? 0,
    seen,
    stop: async (): Promise<void> => {
      await server.stop(true);
    },
  };
};

export type { FakeMcpHit, FakeMcpServer };
export { fakeMcpServer };
