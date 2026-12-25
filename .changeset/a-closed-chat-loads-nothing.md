---
"akanjs": patch
---

A page with `Agent.Chat` no longer fetches the chat until somebody wants it. The launcher and the shortcut come with the
page. The session, the panel and the composer, 34 KB of compressed script, came right after the first paint on every page
that mounts a chat, opened or not. Now a pointer over the launcher, its focus, a press, the shortcut or `open` fetches
them.

- A press before the code is there opens the panel as soon as it is. Meanwhile the launcher pulses, also one from
  `_overrides.tsx`.
- A chat that is open from the start, one under an `AgentProvider` or an `Agent.Zone`, and one whose `persist` is a
  `SessionHistory` of your own are fetched at once, as before.
- `Agent.Chat.preload()` fetches the chat ahead, for a button of your own that opens it.
- A chat whose code could not be fetched keeps its launcher and leaves the page as it is; the page used to give way to
  "This page could not be loaded." The next press asks again. Where only a new document can bring the code back, after a
  deploy or in Safari, the page loads again and the chat opens there.
- `Agent.useScreenActions()` lists the screen's own tools only. `goBack` and `readScreen`, which the runtime adds for the
  agent, were in the list on a page with a chat and not on another.
- An app without a chat still builds without one: its CSR and native pages hold nothing of it.
