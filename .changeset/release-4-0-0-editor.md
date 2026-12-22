---
"@akanjs/language": patch
"@akanjs/vscode": minor
---

The Akan.js VS Code extension (`akanjs.akan`) is the formatter for TypeScript and JSON, through `bun fmt`, and shows what the untyped `bun lint` pass finds in a file when it is opened or saved. It needs Bun 1.5 or later (`akan.bunPath` names one that is not first on `PATH`), does neither in an untrusted workspace, and never reads an env file. `akan.format.enabled` and `akan.lint.enabled` turn each off. The Biome extension is not used.

- `@akanjs/language` takes `typescript` `>=5.0.0 <7`: TypeScript 7's package exports no compiler API, and the range admitted a version it crashed on.
