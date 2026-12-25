---
"akanjs": patch
"use-agentic": patch
"@akanjs/devkit": patch
---

Answers of a language model arrive whole, on the providers as they are today. This holds for the in-page chat and for
`agentService.loop`.

- **DeepSeek and Gemini 3 answer the second request of a conversation.** Both want the model's own thinking back
  (`reasoning_content`, `thought_signature`) and answered 400 without it. A run stores it in the message's
  `providerContent`; the page's chat gets it sealed, in the message's new `kept`, and can neither read nor change it. If
  you store the chat on your server, store each message whole. A conversation that lost it, one stored before this
  release for example, is asked again with DeepSeek's thinking off or Google's stand-in for a signature, once for each
  such conversation.
- **What a page sends as `providerContent` is left out.** Only what the server sealed, or a run on the server stored, goes
  back to the provider. A conversation of `agentService.loop` that a page goes on with over the chat's relay continues
  without the thinking its run stored; on the server it keeps it.
- **An answer may take longer than two minutes.** The limit is now on the provider's silence: 120 seconds without a
  sign of life. `setLlm({ timeoutMs })` changes it. A call that is not streamed still gets `timeoutMs` as a whole.
- **A provider that is busy is asked again**, up to twice, on a 408, 409, 429 or 5xx and on a connection that was never
  made. `retry-after` and `x-should-retry` are followed, no wait is longer than 30 seconds, and a stop or the end of
  `wallMs` ends it. Nothing is repeated once a word of the answer was shown, or where the request may still be running
  (a 504, a connection lost halfway). `agent.error.llmRequestFailed` carries `retryAfter` when the provider named one.
- **An answer cut by a filter or a full context is not taken for a finished one.** It ends as `length`, with its text
  kept; one that filled the context before its first word is `contextOverflow`, which the chat and `compact` answer. A
  reason that only one chat-completions host uses for "done", such as Together's `eos`, still ends as `end`.
- **A line break beside a tool call no longer locks a conversation with Claude**, whose API refuses blank text.
- **Claude is asked to cache the conversation**, so each round of a run pays a tenth or less for what the one before
  sent, and 1.25 times the price for what is new. `cache: false` turns it off. It is off on a named `host` and beside a
  `body` of your own until `cache: true` turns it on.
- **The screen's context reaches Claude inside the last tool result**, not as text behind it, which taught the model to
  end its turn with an empty answer.
- **A call written with broken arguments no longer ends the chat's turn** with "ran out of room": the model is told and
  writes it again, as in a server run.
- **Every replica words a summary alike**, so the provider's cache survives a restart. This needs a model key of 32
  characters or more.
- `OpenaiLlm` takes `body`, as `AnthropicLlm` does: the last word on each request.

If you wrote an adaptor on `OpenaiDialect`, give `requestBody`, `turnAnswer` and `consumeStream` your `host`, and
`llmCallSignal` a longer limit as its second argument if you stream. DeepSeek's `deepseek-v4-flash` is retired in favour
of `deepseek-flash`.

API-compatible: every new field, option and parameter is optional, and the declarations that changed only gained them.
