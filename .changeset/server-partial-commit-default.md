---
"akanjs": minor
---

Partial RSC commit is no longer experimental: it is the only navigation mode, and the `AKAN_PUBLIC_RSC_PARTIAL_COMMIT`
env flag is removed. Delete the flag from your env files; setting it now does nothing.

What decides a navigation is the page's own `.config({ rscPatchHeadSafe: true })`:

- A page **without** `rscPatchHeadSafe` is fetched and committed whole on every navigation, as before.
- A page **with** `rscPatchHeadSafe: true` now receives a suffix patch (the page alone is rendered, and the layouts
  above it stay on screen as drawn) on a move from a sibling page under the same layouts, or from another param or
  query of the same page, when the layouts kept are the same ones, no kept layout declares the param or query that
  changed (`.param()`, `.search()`), the locale and the frame settings are unchanged, the layouts' head is the one
  on screen, the page left from rendered its head through the route head, and the page's head fits the 2048-byte
  patch header. Any other move to it, and any patch the browser cannot apply, is a whole-page commit. Before this
  release these pages were committed whole unless the app was built with the flag.

Three things change for every page, opted in or not, because they used to follow the flag:

- A `.head()` made only of `title`, `meta` and `link` tags is drawn by the `AkanRouteHead` client component, layouts'
  part and page's part merged in the browser with the same rules, instead of being written into the Flight payload
  as merged tags. A head holding anything else (a script, a component) is written as before.
- Every `/__rsc` request, prefetches included, names the page on screen in its router-state headers.
- A `Link` prefetch is held for the page it was requested under, so a page prefetched under one page is requested
  once more after a navigation to another.

Removed from `akanjs/server` internals (none was part of a public entry point): `isAkanRscPartialCommitEnabled`,
`validateRscPatchAndRequestFullFallback`, `canApplyAkanHeadSnapshotPatch`, `applyAkanHeadSnapshotPatch`,
`isRscPatchResultCacheEligible`, and the `partialCommitEnabled` parameter of the patch decision functions.

Under `akan start` with a stray `NODE_ENV=production` (a Bun-loaded `.env`, a CI default) the server already served
in dev mode; the RSC worker and the runtime folder now agree with it. The RSC result cache is off by default there,
the worker keeps its dev reload and memory recycling thresholds, a failed render shows its error instead of an
opaque digest, and the runtime folder (child sockets, the log control socket `akan logs` reads) stays under
`local/apps/<app>/runtime` instead of moving to `./runtime`. A production server is unchanged.

A server built after another in the same process (a test file, a script that starts two) no longer inherits the first
one's `setCrossSite` origins or its `setAgentAccess`, `setAgentRequestPolicy`, `setAgentUsage`, `setAgentQuota` and
`setAgentAccountResolver` hooks: each starts from the default, as the rate limit, session refresh, error reporter,
client report and CSR head settings already did.

On Windows, a worker, hosted app or RSC worker that outlives its stop wait is now ended with its whole process tree
(`taskkill /t /f`), not alone.
