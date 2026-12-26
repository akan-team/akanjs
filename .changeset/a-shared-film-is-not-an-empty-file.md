---
"akanjs": patch
---

A film of about 500 MB or more, shared to an installed web app, arrived as an empty file, because that is how Chrome
hands over a file it has no room to read. An app that saved what `useIncoming()` lists saved nothing and removed the
item. Such a file is now in `skipped` with the reason `size`.

API-compatible: no name or type changes.
