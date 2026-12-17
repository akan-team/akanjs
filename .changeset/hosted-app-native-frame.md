---
"akanjs": minor
---

A page on another origin, such as a native app's `app://localhost`, can frame a hosted app. The host's cookie is not sent in that frame, so `admit` can now take who is calling from the address: for `/apps/ticket/~<pass>/en` it returns `segment: "~<pass>"`, the app gets `/en`, and its scripts, API calls, socket and redirects keep the pass in their addresses. The app's cookies are still set for `/apps/ticket`, so none of them holds a pass. `frameAncestors: ["app://localhost"]` beside it adds origins to the `frame-ancestors` of that response alone and drops its `X-Frame-Options`, with the rest of the app's policy as it was; a page whose policy says `'none'` stays unframed. Both are applied by the host, so the hosted apps need no new version. An admission that names neither is answered as before.
