---
"akanjs": patch
---

A page that holds an agent session, with `Agent.Zone` or `agentSessionOf`, starts with 1.6 KB less compressed script. What
posts a turn to the server is fetched as a chat opens or, without a chat, at the first turn. What writes the summary of a
long conversation is fetched when one is compacted.

- A turn or a `/compact` whose code cannot be fetched says that the server was not reached, and the next one asks for it
  again. Stop ends the wait for it.
- A conversation that is due for a summary goes on without one until that code is there.
