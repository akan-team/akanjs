---
"@akanjs/cli": patch
"@akanjs/devkit": patch
"akanjs": patch
---

`import X from "package"` means in a built app what it means in a test. For a package written as CommonJS that marks
itself `__esModule`, a build gave the whole `module.exports` instead of its `default`. A component such as `CountUp` of
`@libs/util/ui` then stopped its page with React's error 130, and a server file called an object as a function.

- The pages, the client components, the `?csr=true` and phone bundles, workers and the server bundle all follow Bun's
  runtime now. So do `import * as`, `export { default } from` and `await import()`.
- Under `akan start`, the browser gives a package marked `__esModule` that has no `default` as its own default. It was
  `undefined`. `await import()` of a CommonJS package has a `default` there as well.
- A package's own files keep the meaning they had.

API-breaking: where an app or a library reads `X.default` of such a package, read `X`. Where it reads another export off
`X`, import that one by name: `import X, { other } from "package"`.
