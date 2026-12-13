---
"akanjs": patch
---

The in-page agent (`Agent.Chat`, `AgentSession`) and the server's `agentService.loop` now repair a transcript by one
rule, so the page's chat gains three fixes the server loop already had. A tool result answers the nearest call before
it with that id, so a model that reuses a call id across turns no longer leaves the later call unanswered, which
made the provider refuse every later turn. A second result for the same call is dropped instead of sent. The results
that answer one assistant message are posted as one `tool` message instead of several.

The `akanjs/service` wire types `AgentWireAttachment`, `AgentWireReference`, `AgentWireToolResult`,
`AgentWireContext` and `LlmLimits` are now the same declarations the page's agent uses, under the same names and
with the same fields. `AgentWireMessage`, `AgentWireToolCall` and `AgentWireTool` extend them. No code needs to
change.
