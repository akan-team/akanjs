---
"akanjs": patch
---

An MCP App or a page prompt whose record is gone says so. A page that hands `fetch.view*` on without awaiting it, as the docs show, told the assistant "`ticket` did not load for this account.", so a person who asked for a deleted ticket heard that they may not see it, and a host drew a box that could not be loaded. When none of a screen's reads answers and it hands one that failed on to be drawn, the call is now refused in the documented words: `No screen exists for these arguments.` for a missing record, `This screen is not available to the signed-in account.` for a refusal, and `The page failed to load.` for anything else. A page that catches the failure itself, or hands the read on beside an `error` of its own as `Load.View` takes one, is drawn as it was. Beside reads that did load, each one that failed says which of the three it was.

API-compatible: `PagePromptRecord` gains an optional `refusal`.
