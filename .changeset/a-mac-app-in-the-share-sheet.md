---
"@akanjs/native": patch
"akanjs": patch
---

A Mac app with `share` under `native.incoming` is in the Mac's share sheet now, as a phone app is in the phone's. A
selection, a link or files from the Finder are saved for it: `useIncoming()` lists them at once in an app that runs, else
the next time it opens. The app gets copies, so `done` never touches the person's own files.

It takes an app signed with an Apple certificate (`--sign`) and no provisioning profile. Any other build stays out of the
share sheet, and the build says so. An app without `share` builds as before.

API-compatible: nothing is removed. A plugin's desktop part is told one more folder, and a Mac app that lists `share`
already gets the entry with its next signed build.
