---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

The second `akan start` of an app, and every one after it, has its first page interactive much sooner: the client modules
the last server built are kept in `.akan/artifact/ssr-dev` and taken as they are, where each start built every one again.
A module is taken only while everything it was made from still reads the same: its source by content, what each of its
imports leads to, the package.json and tsconfig files above it, the install of an npm package, the app's config and env,
akanjs and Bun. What changed while the server was off (an edit, `bun install`, another branch) is built again, as is a
file a killed process left half written. A save that sends a running server to a whole client build, one to a signal for
example, takes the unchanged modules too.
