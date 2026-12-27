---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

`http` works in an app. Every call answered `NOT_ALLOWED`, because no setting opened an address for it. It now reaches the
servers your page may call: every `https` one by default, or those your own `native.csp` names in `connect-src`. The app
sends the request and not the page, so the page can read the answer of any of those servers, whatever their CORS rules
say. The build warns when the policy names no server and `http` or `transfers` has nowhere to go.

A phone app that already lists `http` gets those addresses with its next build for the store, and takes updates again
from then on.

`filesystem` can write into the documents folder. `documentPaths` in `native` lists what the app may touch there:
`["My App/**"]` for one folder and what is in it, `["**"]` for all of it. Without it `base: "documents"` answers
`NOT_ALLOWED`, as before. On a computer that is the person's own Documents folder, on a phone the app's.

API-compatible: `documentPaths` in `native` is new and optional.
