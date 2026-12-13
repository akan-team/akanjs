---
"@akanjs/code": patch
"akanjs": minor
---

`akan code` now refuses, when signing in to an MCP server, a protected-resource document that names a different
resource (RFC 9728 §3.3) and an authorization-server document whose issuer is not the one asked about (RFC 8414
§3.3), as `akanjs/server`'s `RemoteOAuth` already did. It also ignores a `resource_metadata` url on another origin
than the MCP endpoint, takes only `http(s)` endpoints without credentials out of a server's metadata, and reads a
Streamable HTTP answer by its request id instead of the first `data:` line of the stream; an HTTP MCP server that
answers a request with no JSON-RPC answer now fails that request with its status. Nothing to change in `mcp.json`
for a server that publishes correct metadata.

The "No API key configured" message names the right variable for a provider with a dash in its id
(`AMAZON_BEDROCK_API_KEY`, not `AMAZON-BEDROCK_API_KEY`), and the workspace `.env` is read as Bun reads it: an
`export ` prefix, a trailing `# comment` and matched quotes are understood.

`akanjs/common` gains `McpOAuthClient` (discovery, PKCE S256, the registration body and the authorize url, over a
reader the caller supplies) and `McpWire` (JSON-RPC and event-stream framing of an MCP client), which
`akanjs/server`'s `RemoteOAuth` and `RemoteMcp` and the terminal agent now share. The MCP version constants
(`MCP_MODERN_VERSION`, `MCP_LEGACY_VERSION`, `MCP_LEGACY_PRIOR_VERSION`, `MCP_SUPPORTED_VERSIONS`,
`McpProtocolVersion`) are exported from `akanjs/common` too and stay exported from `akanjs/signal`.
