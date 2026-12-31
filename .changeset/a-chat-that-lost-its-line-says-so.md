---
"akanjs": patch
"use-agentic": patch
---

The in-page assistant says in the page's language that the server cannot be reached. A line that went while an answer was written, or before a turn, showed the browser's own words in the chat, "Load failed" or "network error", in every language. The chat now reads the sentence that any other failed action on the page shows, and the failed message's `errorCode` is `base.error.serverUnreachable`.

A page reloaded or left in the middle of an answer no longer keeps such a failure in the stored conversation: what was written stays, as after Stop.

A chat over `httpRunner` alone reads the code `connectionLost` beside the browser's words. A request that got no answer ends its turn with an error event like any other failure, where the runner threw before.
