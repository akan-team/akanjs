---
"@akanjs/devkit": patch
"@akanjs/cli": patch
"create-akan-workspace": patch
---

Running `bun check -p apps/<app>/tsconfig.json` by hand no longer breaks the app: `akan sync` and `akan verify` refused
the `tsconfig.bun-check.tsbuildinfo` it leaves as an unsupported root file. The scan now skips a type checker's
`*.tsbuildinfo` wherever it lies, and the `.gitignore` of a new workspace ignores every one of them. In an existing
workspace, add `**/*.tsbuildinfo` to the root `.gitignore`.
