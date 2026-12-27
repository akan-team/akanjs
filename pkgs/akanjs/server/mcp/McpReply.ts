import { getEnv } from "akanjs/base";
import { MCP_META_SERVER_INFO, type McpEra, type McpJsonRpcResponse } from "../../signal/mcp";
import type { McpSurface } from "./McpShelves";

export interface McpCall {
  id: string | number | null;
  method: string;
  params: Record<string, unknown>;
  era: McpEra;
  req: Request;
  ui: boolean;
  surface: McpSurface;
  inProcess?: boolean;
}

export interface McpCacheHint {
  ttlMs: number;
  cacheScope: "public" | "private";
}

export class McpReply {
  readonly #version: string;

  constructor(version = "0.0.0") {
    this.#version = version;
  }

  serverInfo() {
    return { name: `${getEnv().appName}-mcp`, version: this.#version };
  }

  result(call: McpCall, result: object, cache?: McpCacheHint, headers?: Record<string, string>) {
    return Response.json(this.envelope(call, result, cache), { headers });
  }

  envelope(call: McpCall, result: object, cache?: McpCacheHint) {
    // `resultType`, server-info `_meta` and cache hints are modern-era only; `nextCursor` (both eras) is in `result`.
    const own = (result as { _meta?: Record<string, unknown> })._meta;
    if (call.era !== "modern") return { jsonrpc: "2.0", id: call.id, result } satisfies McpJsonRpcResponse;
    const _meta = { [MCP_META_SERVER_INFO]: this.serverInfo(), ...own };
    return {
      jsonrpc: "2.0",
      id: call.id,
      result: { resultType: "complete", ...cache, ...result, _meta },
    } satisfies McpJsonRpcResponse;
  }
}
