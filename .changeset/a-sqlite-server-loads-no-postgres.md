---
"akanjs": patch
---

A built server on SQLite no longer loads most of the Postgres code when it starts: that code waits in files of its own
until a server runs in `cluster` mode. An app's own adaptor that takes the name of one Akan.js brings is now refused
when the server starts, and no longer when it is constructed.
