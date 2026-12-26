---
"akanjs": patch
---

People open files with an app: from "open with", by a double click, or from another app. `native.incoming.documents` in
`akan.config.ts` names the types, a type of the app's own with `role: "owner"`, on iPhone, Android, macOS, Windows and
Linux; the page of `native.incoming` opens and `useIncoming()` lists the file as an item of `kind` `"open"`. A desktop
app gets the file where it lies, a phone a copy. An installed web app takes files in Chrome and Edge with `fileHandlers`
in its manifest. There, `file.url` serves anything but media, fonts, PDF and SVG as `application/octet-stream`;
`file.mime` names its type.

The person chooses the default app. On Windows and Linux no type is taken from another app; on Linux the app that opened
a type before is therefore written down as the person's choice. On a Mac your app may open a type by default that no
other app names exactly, until the person chooses.

It ran on the iPhone simulator, an Android emulator, a Mac and a Linux without a screen, not on a real phone yet, and not
on Windows.

A link or a file now brings a desktop app's window to the front when it was hidden or minimized.

API-compatible: `documents`, `fileHandlers` and the desktop side of `akanjs/client/native/incoming` are new, `share` is
optional beside `documents`, and an app without `documents` changes only in the window that comes forward.
