---
"akanjs": minor
---

feat(akanjs): a server serves the CSR document without SSR

A server could turn SSR off only together with CSR, so an app that wanted the browser to render its pages still
paid for the RSC worker. Now `AKAN_SSR=false AKAN_CSR=true` keeps CSR alone: every page path answers the built CSR
document, the bundle's files and `public/` are served as before, and no RSC worker starts. The minimal app runs in
one 64 MB process this way.

- `AKAN_SSR=false` alone still means an api-only server; CSR without SSR is asked for by `AKAN_CSR=true` or `1`.
- The build is unchanged and still makes both surfaces, since the CSR bundle inlines the stylesheet the SSR build
  compiles. A build with `web: { csr: false }` has no CSR to keep, and `akan start` ignores both variables.
- A request the browser did not make as a navigation gets no document, so a missing script or image answers 404.
- Under a gateway, the immutable `/_akan/*` files are served by the gateway for a CSR-only server too.

Upgrade: no step is needed. A deployment that set both `AKAN_SSR=false` and `AKAN_CSR=true` used to serve the API
alone and now serves the CSR document; drop `AKAN_CSR` to keep it api-only.
