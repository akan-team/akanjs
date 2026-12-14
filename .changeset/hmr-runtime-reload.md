---
"akanjs": patch
---

A dev tab reloads when the restarted backend runs another HMR client, CSR dev runtime or SSR dev shim than the page
was served with, so a save to `hmrProtocol.ts` or a browser runtime's source no longer leaves open tabs on the old one.
