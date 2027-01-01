---
"akanjs": patch
"use-agentic": patch
---

The in-page assistant notices a line that goes silent without closing, as when a phone changes networks or a proxy drops a connection without a word. The chat kept its turn running until the person pressed Stop. The server sends a sign of life every 15 seconds while a model thinks, and after three that did not come the turn ends as a lost line does, with the sentence that the server cannot be reached.

A page that slept waits again after it wakes before it says so. A chat over `httpRunner` and a server of its own is held to that server's pace, and one whose server sends no such sign is waited for as before.
