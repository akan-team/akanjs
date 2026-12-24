---
"akanjs": patch
---

A server on SQLite that stops answers the statements that wait for the event loop to go round, and what their callers
ask next, before it closes the database. They failed with "Database has closed", which lost work begun just before a
stop and could end `akan test` with an error although every test passed.
