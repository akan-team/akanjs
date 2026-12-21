---
"akanjs": patch
---

`@libs/shared` refuses an MCP client's OAuth token at every `pubsub` and `message`. `/mcp` publishes neither, so the token could already reach no tool there, yet over the websocket it could still subscribe to any room its account's guards admit. Like an `mcp: false` endpoint, such a call now answers 403 `shared.error.agentTokenNotAllowed`, unless a `Person`-style guard already refuses agents. A token an app mints for its own client is left to the app's policy, as before.
