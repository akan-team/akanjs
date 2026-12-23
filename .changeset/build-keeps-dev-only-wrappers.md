---
"@akanjs/devkit": patch
---

A dev-only page keeps working in a running `akan start` after `akan build` ran beside it. A build leaves dev-only routes
out, and it also deleted the generated files the dev server had made for them, so opening a page under a dev-only
`_overrides.tsx` answered 500 (`Could not find the module … in the React Client Manifest`), or logged that the
dictionary groups of the route could not be read, until the server was started again. A generated wrapper is now
removed only once the page file it wraps is gone.
