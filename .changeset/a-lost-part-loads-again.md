---
"akanjs": patch
"@akanjs/devkit": patch
---

A part loaded with `lazy()` loads at the next try when its file was lost with the line. Such a part stayed away in every
browser until the page was loaded anew, also once the line was back: under an error boundary of the app, its "try again" drew
the failure again. Now the part asks for its files each time it is drawn after a failure, in the same page, so what was typed
elsewhere on it stays. Without an error boundary around it a lost part still takes the page down.

A build has the page ask for all files of a late `import()` first and runs the `import()` once they are there, because Safari,
and Firefox in its older versions, never fetch a module again that an `import()` failed to get. This holds for any `import()` in client code whose
failure the app catches. The error it catches then has the code `scriptNotLoaded`, so an app can say that there is no
connection: `AkanError.is(error, "scriptNotLoaded")`. Its message is Chrome's own, as before.

API-compatible: `ClientRuntimeErrorCode` gains `scriptNotLoaded`.
