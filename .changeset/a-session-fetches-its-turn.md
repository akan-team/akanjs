---
"akanjs": patch
---

A page that holds an agent session, with `Agent.Zone` or `agentSessionOf`, starts with 1.6 KB less compressed script. What
posts a turn to the server is fetched as a chat opens or a zone mounts, and for any other session at its first turn. What
writes the summary of a long conversation is fetched once there is a conversation.

- A turn or a `/compact` whose code cannot be fetched says that the server was not reached, and the next one asks for it
  again. Stop ends the wait for it. When a deploy took the file, the page loads again: a conversation with `persist` is
  still there, any other is not.
- A conversation that is due for a summary goes on without one until that code is there.
