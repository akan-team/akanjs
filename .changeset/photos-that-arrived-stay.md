---
"akanjs": patch
"@akanjs/devkit": patch
---

`fileUpload: "each"` on an upload mutation sends the files a person picks together one by one, three at a time. What arrived stays in the form when the line drops, and the message names what to pick again. Until now the whole pick was lost. A file the server refuses no longer takes the others with it.

`fileUpload: true` works as before: the mutation gets the whole pick in one call. With `"each"` it gets one file a call, so a `rateLimit` on it counts every file. `fetch.uploadFiles` sends one call either way.

API-compatible: `fileUpload` takes one more value, and an endpoint that names `true` or `false` reads as before.
