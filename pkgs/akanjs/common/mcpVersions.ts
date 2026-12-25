// `2026-07-28` is stateless (no `initialize`, session id or server stream). A legacy server may decline to issue
// `Mcp-Session-Id`, so both legacy revisions — wire-identical for this POST-only surface — share the same handler.
/** @internal */
export const MCP_MODERN_VERSION = "2026-07-28";
/** @internal */
export const MCP_LEGACY_VERSION = "2025-11-25";
/** @internal */
export const MCP_LEGACY_PRIOR_VERSION = "2025-06-18";
/** @internal Newest first — `server/discover` and `initialize` both answer with this order, and `#negotiate` reads the ends. */
export const MCP_SUPPORTED_VERSIONS = [MCP_MODERN_VERSION, MCP_LEGACY_VERSION, MCP_LEGACY_PRIOR_VERSION] as const;
/** @internal */
export type McpProtocolVersion = (typeof MCP_SUPPORTED_VERSIONS)[number];
