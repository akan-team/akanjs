---
"akanjs": patch
---

With several servers on PostgreSQL, `libs/shared` makes the changes of one member's status one after the other. Two at the same moment could both read the status before either wrote, and one was lost: a member restricted again came back active when the earlier restriction ran out just then.
