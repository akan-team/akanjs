---
"akanjs": patch
"@akanjs/code": patch
---

Nine places told the type checker that a value had a shape it does not always have, and each hid a fault:

- `akan tunnel` no longer ends when a visitor's browser dies while it holds a websocket. The close code of a line that
  breaks (1006) cannot be sent on, and trying to threw in the process that serves the tunnel. The app's socket is closed
  with 1001 now.
- **Send** on a message endpoint's page of the API docs sends the arguments written there. Every one went out as
  undefined. A null between the texts of a nullable endpoint is shown as a line, and no longer turns the texts before it
  into a list of letters.
- A method under `@Toast()` that rejects with no reason (`Promise.reject()`) ends its loading toast and is logged, as any
  other failure is, and `useFetch` tells `onError` of such a promise. Both threw while they read the message.
- A `Tab.Menu` drawn outside a `Tab` is a button that switches nothing. It broke the page.
- `level=constructor`, or any other name every object has, is no longer taken for a log level.
- `@akanjs/code`: `web_search` answers a refused request (a wrong key, a spent quota) with its status. It said
  "(no results)", so the agent went on as if the web held nothing.
- `@akanjs/code`: a line sent to `--rpc` or `--rpc-listen` that is JSON but no command frame, `null` for one, is answered
  as malformed. It ended the agent.
