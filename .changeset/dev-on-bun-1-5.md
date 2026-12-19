---
"akanjs": patch
"@akanjs/devkit": patch
---

Two dev fixes for a workspace that runs 3.5 on Bun 1.5.

- **A page or layout edit swaps the route in place again.** Bun 1.5's Fast Refresh transform registers a call that takes a function, so `export default page().render(() => …)` looked like a component to the dev registry: the edit stayed inside the page module and a CSR page kept showing the old route until a reload. Only a function the transform registered counts as a component now.
- **A package file with a top-level await** is left out of the dev registry and named in the log on Bun 1.5 too, whose message for it differs from 1.4's.
