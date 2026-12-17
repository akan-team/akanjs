---
"akanjs": minor
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A server that answers many hosts, such as one per tenant, can give each its own MCP OAuth resource. `option.setMcp({ auth: { resolve } })` takes the request and returns `{ resource, authorizationServers }` for its host, or `null` for the fixed `auth.resource` and `auth.authorizationServers`. The protected-resource metadata, the `resource_metadata` in a 401, the audience check, the `Origin` check and an MCP App view's origin all follow it, shelves included. Until now every host's `/mcp` named the fixed resource, and clients refuse to sign in when the resource names another host than the one they connected to.

A token issued for one host is refused on another, and a token for the fixed `auth.resource` passes on every host. A host the resolver names passes the DNS-rebinding check without being declared in `AKAN_ALLOWED_HOSTS` or `AppHosts`, so return only hosts the app serves. A resolver that throws answers 503. Without `resolve` nothing changes.
