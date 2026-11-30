---
"akanjs": patch
---

`AnthropicLlm` no longer loses a whole turn to one tool whose schema names no `type`.

- **What failed.** A tool's `parameters` of `{}`, or an object schema without `type` (`{ properties: { … } }`), went to the API unchanged as `input_schema`. Anthropic then refused the turn with 400 `tools.N.custom.input_schema.type: Field required`, so one such tool failed every turn. An app forwarding a no-argument tool's schema as `{}` sends one, and so may an MCP server's `inputSchema`. A chat-completions provider reads the same schema as an empty object, so the failure showed only once a run switched to Claude.
- **What it sends now.** Such a schema goes as `{ type: "object", properties: {}, … }`, keeping whatever else it names, for the plain tools and the deferred ones alike.
