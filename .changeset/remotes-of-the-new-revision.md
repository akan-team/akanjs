---
"akanjs": patch
"@akanjs/devkit": patch
---

An agent's `remotes` reach a server that speaks only the `2026-07-28` revision of MCP. Connecting to one failed before with `remoteProtocol`.

A server is still opened with `initialize` and asked nothing new when it answers. One that refuses it is asked `server/discover`, and then every request names the revision, the client and its capabilities in `_meta`, repeats method and name in headers, and repeats an argument the tool marks with `x-mcp-header`. A tool with too many marked headers is left out. After `initialize`, later requests name the revision the server answered with, not the one asked for.

API-compatible: `McpWire.headers` takes an optional `version`.
