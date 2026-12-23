---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan verify`, `akan lint`, `akan typecheck` and `akan build` no longer wait forever for a checker that never exits.
The type check, `bun lint` and `bun fmt` are stopped after 15 minutes with a message naming the one that hung, and
`AKAN_CHECK_LIMIT_MINUTES` gives a large project longer. A command that has ended is no longer waited for because a
process it left behind still holds its output open. The same limit holds for the lockfile `akan build` prunes for the
image, which waits for a registry when a package is not locked yet.

A failing command also hands over its whole report before it exits. Piped into a slower reader (`akan verify --format
json | jq`), it stopped after the first 64 KB, and a type check with thousands of errors came out as broken JSON.
