import { bearer, safeEqual } from "@/lib/security";
import { publicRateLimit, clientIp } from "@/lib/rate-limit";
import { callMcpTool, getMcpConfig, allowedMcpTools } from "@/lib/mcp";
import { getPluginSkills } from "@/lib/plugins-store";

/**
 * EdgePress MCP server (Streamable HTTP, JSON-RPC 2.0). Lets external agents
 * (Claude, etc.) manage the site as tools. Auth: Bearer token from the admin
 * MCP settings. This is the flagship "manage your site from chat" surface.
 */
const PROTOCOL_VERSION = "2025-06-18";

function rpc(id: unknown, result: unknown) {
  return Response.json({ jsonrpc: "2.0", id, result });
}
function rpcError(id: unknown, code: number, message: string, status = 200) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status });
}

export async function GET() {
  // Minimal discovery for clients that probe with GET.
  return Response.json({ name: "edgepress", version: "1.0.0", transport: "streamable-http" });
}

export async function POST(request: Request) {
  const cfg = await getMcpConfig();
  if (!cfg.enabled) return new Response("MCP is disabled", { status: 404 });

  if (!await publicRateLimit(`mcp:${clientIp(request)}`, 20)) return new Response("Too many requests", { status: 429 });
  const token = bearer(request);
  if (!cfg.token || !safeEqual(token, cfg.token)) return new Response("Unauthorized", { status: 401 });

  const body = (await request.json().catch(() => null)) as { id?: unknown; method?: string; params?: Record<string, unknown> } | null;
  if (!body || typeof body.method !== "string") return rpcError(body?.id ?? null, -32600, "Invalid Request");

  const { id, method, params } = body;

  switch (method) {
    case "initialize": {
      // Installed plugins can teach the agent how to use them (SKILL.md).
      const skills = await getPluginSkills().catch(() => []);
      const skillText = skills.length
        ? "\n\nInstalled plugin skills:\n" + skills.map((s) => `### ${s.name}\n${s.skill}`).join("\n\n")
        : "";
      return rpc(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "EdgePress", version: "1.0.0" },
        instructions: "Manage permitted EdgePress page operations." + skillText,
      });
    }

    case "notifications/initialized":
    case "notifications/cancelled":
      return new Response(null, { status: 202 });

    case "ping":
      return rpc(id, {});

    case "tools/list":
      return rpc(id, { tools: allowedMcpTools(cfg.mode) });

    case "tools/call": {
      const name = String(params?.name ?? "");
      if (!allowedMcpTools(cfg.mode).some(t => t.name === name)) return rpcError(id, -32602, "Tool not permitted");
      const args = (params?.arguments as Record<string, unknown>) ?? {};
      try {
        const result = await callMcpTool(name, args, cfg.mode);
        return rpc(id, result);
      } catch (e) {
        return rpc(id, { content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : "tool failed"}` }], isError: true });
      }
    }

    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}
