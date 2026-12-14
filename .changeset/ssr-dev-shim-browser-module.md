---
"akanjs": patch
---

The SSR dev registry's injected bootstrap is now a typed TypeScript module under `akanjs/server/hmr/browser/`, bundled once per dev server with `Bun.build`. A dev page behaves as before. A script that fails to load, or a registry module required before the registry loaded, now throws an `SsrDevShimError` with a code (`ssrDevScriptLoadFailed`, `ssrDevRegistryMissing`) instead of a plain `Error`.
