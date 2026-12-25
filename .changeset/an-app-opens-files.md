---
"akanjs": patch
---

People open files with an app: from "open with", by a double click, or from another app. `native.incoming.documents` in
`akan.config.ts` names the types, a type of the app's own with `role: "owner"`, on iPhone, Android, macOS, Windows and
Linux; the page of `native.incoming` opens and `useIncoming()` lists the file as an item of `kind` `"open"`. A desktop
app gets the file where it lies, a phone a copy. An installed web app takes files in Chrome and Edge with `fileHandlers`
in its manifest. No type is taken from another app: the person chooses the default.

API-compatible: `documents`, `fileHandlers` and the desktop side of `akanjs/client/native/incoming` are new, and `share`
is optional beside `documents`.
