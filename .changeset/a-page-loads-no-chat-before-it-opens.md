---
"akanjs": patch
"use-agentic": patch
---

A page that uses a small part of the in-page agent, such as `Agent.Guide`, no longer brings the chat's session with its first JavaScript, which is about 11 KB lighter (Brotli). A page that shows `Agent.Chat` fetches the session with the chat, right after the first paint; a page without a chat never fetches it.
