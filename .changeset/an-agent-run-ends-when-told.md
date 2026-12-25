---
"akanjs": patch
"use-agentic": patch
"@akanjs/devkit": patch
---

An agent run ends when it is told to, is metered and limited for what it does, and loses nothing it said.

- **An approval answered twice ran its tool twice.** The loop knows of no other run, so a double click or a second tab
  made a second payment. `agentService.loop` takes `claim(call, { tool })`, awaited right before a call runs, and only
  `true` runs it: write one row per call under a unique index. The run that came second runs nothing and ends as
  `awaiting` with `claimed: true`. Without `claim` nothing changes. The docs page on the server loop has a sample.
- **`wallMs` and the stop button did nothing while a turn waited for the one before it**, and a quota hook that never
  answered locked its person out for good. Both waits now end at once, and a quota hook that has not answered in 30
  seconds refuses the turn with `base.error.gatewayTimeout`. The loop's waits for the request policy, the account
  resolver and the tool listing end the same way.
- **A provider that sends no token counts was metered at zero**, so no quota and no `budget.tokens` ever ended a run.
  Such an answer is now metered at an estimate, which errs high, with `estimated: true` on the usage report and on the
  loop's `usage` event. A ledger that adds up `usage` needs no change. The server warns once per model.
- **All server runs shared one rate limit per endpoint.** `rateLimit` counts the caller's address, and a call made in
  the server has none. A call through `AgentToolsRole` or `agentService.loop` that names no `ip` is now counted by its
  account, so each account has the whole budget of the endpoint to itself; an app that relied on one budget for all of
  them sets a lower one, or counts for itself. An HTTP caller whose address is unknown shares the one budget as
  before. `loop` also takes the `ip` and `headers` of the request that started it.
- **The text of a run that was stopped or broke off was missing from its transcript.** `onMessage` now gets what had
  arrived, with `cut: true`, before the last event. An app that stored the streamed text itself stops doing so. Store
  the message whole: a run repeated on it asks for that answer again, as before.
- **A model that answered with nothing ended the chat without a word.** The chat now says so in the app's language
  (`base.agentNoAnswer`), and the loop's `done` event carries `noAnswer: true` beside `stop: "end"`.

API-compatible: every new option, event field and message field is optional.
