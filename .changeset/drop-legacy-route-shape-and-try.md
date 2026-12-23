---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A route file is read only as a chain, and `@Try()` is gone.

- A `page/` file whose default export is a function, the shape with `pageConfig`, `head`, `Loading` and other named exports beside it, now fails `akan build` and the load with `has no route chain as its default export`, where it loaded with a warning. `assertGuardOnChain` is removed from `akanjs/client`, since a guard can only be a stage now, and `resolveRouteModule` refuses such a module instead of passing it through.
- `Try` and `MethodWrapDecorator` are removed from `akanjs/server`. The `libs/util` storage adaptors catch a failed delete themselves; it logs a warning and returns `false`, where it returned `undefined`.

API-breaking: write each route file as one `page()`, `layout()` or `rootLayout()` chain, moving every named export into a stage of it (the "Migrating `page/` to the route chain" recipe maps each one); drop calls to `assertGuardOnChain`; replace `@Try()` with a `try`/`catch` that logs and returns a sentinel such as `null`.
