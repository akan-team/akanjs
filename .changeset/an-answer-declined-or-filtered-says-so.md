---
"akanjs": patch
"use-agentic": patch
---

A model that declines through a chat-completions host is told as declined. Such a host puts the model's words in a `refusal` field beside the content, on an answer that counts as finished, and `OpenaiLlm` read past it: the chat said "The model gave no answer", and a run of `agentService.loop` ended as finished with nothing said. Both now end with `agent.error.llmDeclined`, as with `AnthropicLlm`, and the answer's tokens are still counted.

An answer that the provider's content filter ended no longer asks for a higher answer limit, which could not have helped. What was written stays, and the chat says that the filter ended it. That sentence and the one for a full answer are in the page's language now; both were English everywhere.

API-compatible: `cutBy` on `LlmTurnAnswer` and on the relay's `done` event, and the session option `cutAnswer`, are optional additions.
