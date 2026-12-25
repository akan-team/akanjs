---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

A phone app starts on less code. Its build took a module whole, so a page that names `Memo.Zone.Card` brought every
screen of `Memo` into the code the app reads as it opens. It now takes the file of the part that is named and only the
exports in use, as the web build already did. The code a large app starts on went from 5,060 KB to 4,470 KB. MCP App
views are built the same way.
