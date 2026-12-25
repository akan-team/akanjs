---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

A release that changes one page lets a returning visitor keep more of the other pages' files. Bun gave the variables of
all client files their short names at once, so one more import on one page changed letters, and with them the file
names, on pages nobody had touched. `akan build` now shortens the names in each client file by itself. A joined file
also holds its members in a fixed order, and a file Bun left nothing in is no longer joined to another. Over the same
small edits, a page nobody edited has on average 5.5 KB to fetch again where it had 39.3 KB in an app of 34 pages, and
34.7 KB where it had 55.5 KB in one of 215. A first visit fetches as many bytes as before.
