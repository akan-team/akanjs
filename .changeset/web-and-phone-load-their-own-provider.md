---
"akanjs": patch
"@akanjs/devkit": patch
---

A web page no longer loads the page stack of the phone app, and a phone app no longer carries the web's provider: about
2 KB less brotli on the pages measured and 7.6 KB less in a CSR bundle. `System.Provider` chose between the two as it ran, so
both builds had to keep both. A component a file draws only under `process.env.AKAN_PUBLIC_RENDER_ENV === "csr"` is now
no client file of a web page either.

API-compatible: `SSR` of `akanjs/ui/System/SSR.tsx` has the same members; only how its type is written changed.
