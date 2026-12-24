---
"akanjs": patch
---

`AgentSession` is split into smaller files, one for each thing a conversation holds: its transcript, what the user pointed at, the calls that wait on the user, saving, compaction and the turn loop. Its public members and what they do are unchanged, with one exception: a turn stopped from inside its own first change notification can now be tried again. `retry()` used to answer `false` after it until another message was sent.
