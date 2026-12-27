---
"akanjs": patch
---

A live list ends at what is stored when two writes of one document overlap. The later write could be told first, by a
slow hook of the earlier one or by another server, and the list then kept the older values, or a row that had left it,
until the next write or read. Where a write does not go on from the one told before it, the server reads the document
once more and tells its lists what is stored.
