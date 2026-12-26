---
"akanjs": patch
"@akanjs/devkit": patch
---

`option.setLlm({ retries })`, and `AnthropicLlm.of({ retries })`, say how often a busy or unreachable model provider is
asked again before its refusal is thrown. It stays at twice where it is left out. `retries: 0` throws the first refusal
at once, with its `status` and `retryAfter`, which suits an adaptor that holds several keys and goes on to the next one.

API-compatible: `LlmOption` has a new optional field, `retries`.
