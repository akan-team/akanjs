---
"akanjs": patch
---

fix(akanjs): a hosted app's MCP endpoint names its resource under the mount

A hosted app's MCP endpoint already answered at `/apps/<name>/mcp`, but when the app asked for a token itself it
named `https://host/mcp` as its resource and pointed its challenge at a metadata document at the origin's root,
which the host does not serve. Under a mount a trusted hop forwarded, the resource is now
`https://host/apps/<name>/mcp`, the challenge points at
`https://host/apps/<name>/.well-known/oauth-protected-resource/mcp`, and a token's audience is checked against the
mounted resource. An app at the origin's root is unchanged.
