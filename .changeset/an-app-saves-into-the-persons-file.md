---
"@akanjs/native": patch
"akanjs": patch
---

A native app saves into the file the person opened, and finds it again. `akanjs/client/native/documents` has `save`,
`recent` and `open` for a file opened with the app (`native.incoming.documents`) and for one picked with
`filePicker.pickFiles({ keep: true })`; each carries a `document`. It runs on iPhone, Android, macOS, Windows and Linux,
and in Chrome and Edge on a computer.

A save that does not go through leaves the file as it was and answers why: another app changed it meanwhile, it is gone,
the system refuses, or there is no room. The list of the last 100 documents belongs to the person who is signed in and
goes when they sign out. After a restart an iPhone finds a document under a new name too, the other systems where it was.
A file that Android's file app opened can be saved until the app is closed.

`documents.isSupported("save")` is false in an app installed before this, in Safari and in Firefox. It ran on the iPhone
simulator, an Android emulator and a Mac, not on a real phone, with iCloud or Google Drive, or on Windows yet.

API-compatible: `akanjs/client/native/documents`, `keep` and `document` are new; without them nothing changes, and an app
that names no documents is built with the same files, permissions and update fingerprint as before.
