---
"akanjs": minor
---

feat(devkit): akan build writes the CSR page as script chunks, and a route's chunk is read at its first visit

`akan build` inlined one script into each CSR page, and a WebView tokenized all of it at every start: 17.5 MB for an
app of 196 routes. The build now writes the page's scripts as chunks under `csr/_akan/csr/`, each named by its content
hash. A page reads its entry and the chunks every screen shares. A route whose `page()` / `layout()` chain is written
inline with literal `.config()` values is declared by the build, so the route table is made without its module, and
the module's chunk is read at the route's first visit; any other route file loads as the page boots, as before. On a
Galaxy S23 the app above reads 7.6 MB to show its home, first paint moved from 1.55 s to 1.17 s, and the JS heap after
start from 125 MB to 48 MB. A route's first visit reads its chunk, which took up to 0.13 s there.

`<Link prefetch>` and `router.prefetch` now work on a CSR page: they read the chunks of the page and its layouts and
render nothing. `priority: "low"`, which a `prefetch="viewport"` link sends, reads one module per idle moment. A CSR
`Link` prefetches on hover and keyboard focus by default, as a server-rendered one does.

A native build packs the chunks its target's page can reach into the app's web folder, and an over-the-air update
fetches only the chunks that changed. `akan-native` warns about a `<script src>` of another origin; a script of the web
folder itself is no longer reported. On the web, the server puts each response's nonce on the tags of a `?csr=true`
page that load a chunk, so the script policy needs no change.

Upgrade: rebuild the app; no code change is needed. A deployment that copied only `csr/*.html` out of the build must
copy `csr/_akan/` with it. The dev CSR artifact (`AKAN_DEV_CSR=artifact`) and MCP App views stay one file.
`CsrRouteModuleEntry` may carry a `declaration`, `useLocation` also returns `findPage`, and a CSR `RouterInstance` may
answer `prefetch`.
