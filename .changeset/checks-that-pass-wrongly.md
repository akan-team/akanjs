---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Six checks no longer pass an app that is broken. An app they refuse now did not work before, or put something in public
that it says it keeps back. The one exception is a wrong type in `akan.config.ts`, which stopped nothing until now.

- **A component with a React hook and no `"use client"`** passed `akan verify` and `akan build`, and then the server did
  not start: one such file takes every page down. Both now stop and name the file, the line, the hook, how a page
  reaches it and which file needs the directive. `akan start` says the same and waits for the save that mends it, where
  it restarted for ever. `akan verify` also loads the pages it built, as the server will, which finds other imports
  that are not there. A package's own `"use client"` still does not count: put it on the file that re-exports the
  package.
- **A server file re-exported** by `common/`, `ui/`, `webkit/` or a page (`export { x } from "../srvkit/y"`), or loaded
  there with `import()`, reached the browser unseen. The lint rule and the build now treat it as the import it is.
- **A misspelled setting in `akan.config.ts`** kept its default and nobody said so. It now stops every command that
  starts with the file, with the closest known name; an `akan start` that runs goes on with the last good one.
  `web: { ssr: false }` is one: it never turned pages off, `web: false` does. `akan verify` and `akan typecheck` now
  check the file's types too, so one that loads can still fail there: `AppConfig` and `LibConfig` come from `"akanjs"`,
  and a file that imports them from `"akanjs/devkit"`, which does not exist, needs that one line changed.
- **`devOnly`** was read in one spelling only, so `.config({ devOnly })`, a shared config object or a second
  `.config()` put a dev-only page in production. It is now also read through a `const` of the same file, and a config
  the build cannot read is refused. Where settings come from another file, end with it:
  `.config({ ...shared, devOnly: false })`.
- **`akan verify`** answered `verify ok` where it had checked nothing. Without git it now asks for a target. A change to
  the root `package.json`, `bun.lock`, `tsconfig.json` or `bunfig.toml` alone typechecks every app and library. A file
  moved from one library to another checks both.
- **A page file named in Korean, or with a space** (`page/소개.tsx`, `page/about us/_index.tsx`), was built and always
  answered 404. It now opens, on the server and in a CSR app, and links to it light up as active.

API-compatible: `akanjs/common` gains `encodeRoutePath` and `isSameRouteSegment`; nothing that was there changes.
