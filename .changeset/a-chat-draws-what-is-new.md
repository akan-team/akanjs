---
"akanjs": patch
"use-agentic": patch
---

A long answer no longer stops the page while the assistant writes it. The chat drew the whole answer again for each piece that arrived, so an answer that came quickly, as from a fast model or after a slow line caught up, held the page for longer the longer it was: 28 KB for 2.3 seconds, 64 KB for 10.7, with no key or click answered. Pieces that arrive together are now drawn once a frame, and what the answer has finished is kept as it stands: the same 64 KB hold the page for 0.14 seconds.

A long conversation stays quick too. Each new turn drew every earlier answer again; after 200 turns that took 0.4 seconds a time, and now takes under 0.03.

An app that listens to an `AgentSession` with `subscribe` is told of a growing answer at most once every 16 ms, not once for each piece; `messages` holds the whole text at every moment.

API-compatible: only a class kept for the framework itself has gained members.
