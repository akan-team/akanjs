---
"akanjs": patch
---

`agentService.loop` no longer holds a whole batch for one deferred call. When `approve` answers `"defer"` for one call of a round, the run now runs every call it allowed, stores the refusal of every call it denied, and only then emits `awaiting` for the deferred calls and ends as `"awaiting"`. Before this change, one deferred call held the whole round: an allowed write waited for an unrelated approval. For example, three calendar events the model created beside a mail waiting for the member were made only once the member answered the mail.

- A resume runs only the calls still without a result. `approve` is asked again about those calls alone, so a call that ran beside a deferred one runs exactly once. Its result is stored per call, as before.
- Verdicts are still judged for the whole batch before any of it runs. A result read during the round changes no verdict of that round: a deferred call stays deferred. On a resume, the deferred call is judged with `tainted` rebuilt from everything stored, so a result that ran beside it and that `untrusted` marks reaches `approve` as `tainted: true`. An approver that refuses tainted writes even after the person approved will now refuse such a call.
- A deferred call parks the run ahead of a question (`askUser`), a client tool or a remote open that would park after it. That park, and the calls after it, wait until a resume has the deferred calls decided, as an `answer` is taken only for the first unanswered call.
- On a resume, the stored results arrive in the order the calls ran, so the deferred call's result follows those of later calls in the same tool turn. Every call is still answered in the one turn after it, as Anthropic and the OpenAI dialect pair results by id.

Upgrading needs no step. An approval screen that assumed nothing of a parked round had run should read the stored results: the allowed calls of that round have run.
