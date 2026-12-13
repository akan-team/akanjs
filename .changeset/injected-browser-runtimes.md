---
"akanjs": patch
---

The dev HMR client and the CSR dev registry runtime are now typed TypeScript modules under `akanjs/server/hmr/browser/`, bundled into the injected scripts by `Bun.build` when a dev server first loads them. A dev page behaves as before. A CSR dev runtime failure now throws a `CsrDevRuntimeError` with a code (`moduleMissing`, `helpersMissing`, `entryMissing`, `acceptBeforeLoad`) instead of a plain `Error`; the messages are unchanged.
