---
"akanjs": patch
---

The in-page assistant is told why the server refused it. A tool that ended in a typed `Err` handed the model, and showed the person in the chat, the bare dictionary key. Both now read the dictionary's sentence with its values, "An order can be postponed by 1 to 60 days, not 900", as a run of `agentService.loop` and a client on `/mcp` always did, so the model can put it right by itself. So does a tool a page lends to a run through `AgentClientTools`. The key is still the result's `code`.

A turn that failed inside the server, as where the model's provider cut the answer off, ended in "Internal Server Error", and one a guard refused in the guard's name, both English in every language. The chat now says what a page's own message says of the same failure, in the language of the page.

A component that reads `toolResults[].error` or an assistant message's `error` to tell failures apart reads `code` and `errorCode` instead.

API-compatible: `AgentClientTools` of `akanjs/ui` keeps its constructor, `list()` and `run()`, and a class kept for the framework itself has gained a member.
