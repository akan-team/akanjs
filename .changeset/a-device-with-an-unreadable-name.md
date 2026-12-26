---
"@akanjs/native": patch
---

`discoverServices` of `akanjs/client/native/local-network` finds a device on a Mac whose name is not written in UTF-8, as
some older printers name themselves. It was missing from the list, and one with a long name of that kind ended the search
for all others.
