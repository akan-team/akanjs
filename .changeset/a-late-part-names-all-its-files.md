---
"akanjs": patch
"@akanjs/devkit": patch
---

A part loaded late has all its files asked for at once, also the shared ones the page has not loaded yet, such as the agent
session the chat runs on. Such a file came only after the part's own, one trip to the server later. If it was lost with the
line, the part loads at the next try like any other, in Safari too.

API-compatible: no declaration changed.
