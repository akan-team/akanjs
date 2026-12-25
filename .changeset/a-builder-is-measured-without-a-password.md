---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan start` on a Mac reads how much memory its builder holds without asking for a password. With developer mode off,
which is how a Mac comes, macOS held the reading behind a dialog, and after two seconds a number that counts memory the
builder had already given back was taken instead. A builder that had shrunk was replaced for nothing, and on a Mac short
of memory one that was still too large could be left running.
