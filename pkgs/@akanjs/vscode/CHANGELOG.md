# @akanjs/vscode

## 0.3.11

### Patch Changes

- @akanjs/language@4.0.11

## 0.3.10

### Patch Changes

- @akanjs/language@4.0.10

## 0.3.9

### Patch Changes

- @akanjs/language@4.0.9

## 0.3.8

### Patch Changes

- @akanjs/language@4.0.8

## 0.3.7

### Patch Changes

- @akanjs/language@4.0.7

## 0.3.6

### Patch Changes

- @akanjs/language@4.0.6

## 0.3.5

### Patch Changes

- @akanjs/language@4.0.5

## 0.3.4

### Patch Changes

- @akanjs/language@4.0.4

## 0.3.3

### Patch Changes

- Updated dependencies [ffbae4e]
  - @akanjs/language@4.0.3

## 0.3.2

### Patch Changes

- @akanjs/language@4.0.2

## 0.3.1

### Patch Changes

- b9eba2b: After a module folder is deleted or renamed, go to definition and the names derived from it follow without "Akan: Reindex".
  - @akanjs/language@4.0.1

## 0.3.0

### Minor Changes

- 07596d5: The Akan.js VS Code extension (`akanjs.akan`) is the formatter for TypeScript and JSON, through `bun fmt`, and shows what the untyped `bun lint` pass finds in a file when it is opened or saved. It needs Bun 1.5 or later (`akan.bunPath` names one that is not first on `PATH`), does neither in an untrusted workspace, and never reads an env file. `akan.format.enabled` and `akan.lint.enabled` turn each off. The Biome extension is not used.
  - `@akanjs/language` takes `typescript` `>=5.0.0 <7`: TypeScript 7's package exports no compiler API, and the range admitted a version it crashed on.

### Patch Changes

- Updated dependencies [07596d5]
  - @akanjs/language@4.0.0

## 0.2.0

### Minor Changes

- 2eccc94: The language server and the editor extension read the module convention from `akanjs/common`'s `moduleConvention`, the owner `akan sync`, `akan doctor` and `akan lint` read: which `lib/` folder is a database module, a service or a scalar, which files each kind owns, and which files are generated. `@akanjs/language` exports `WorkspaceIndexHost`, which both run on, and the extension skips every dot directory when it indexes a workspace, as the language server does, not only `.akan`.

### Patch Changes

- Updated dependencies [2eccc94]
  - @akanjs/language@3.5.0

## 0.1.2

### Patch Changes

- @akanjs/language@3.4.0

## 0.1.1

### Patch Changes

- @akanjs/language@3.3.0
