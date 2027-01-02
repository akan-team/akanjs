# @akanjs/language

## 4.0.11

### Patch Changes

- Updated dependencies [30effd7]
  - akanjs@4.0.11

## 4.0.10

### Patch Changes

- Updated dependencies [b4e4181]
  - akanjs@4.0.10

## 4.0.9

### Patch Changes

- Updated dependencies [3c5191e]
  - akanjs@4.0.9

## 4.0.8

### Patch Changes

- Updated dependencies [cf66c8b]
  - akanjs@4.0.8

## 4.0.7

### Patch Changes

- Updated dependencies [0c3db99]
  - akanjs@4.0.7

## 4.0.6

### Patch Changes

- Updated dependencies [68fe8df]
  - akanjs@4.0.6

## 4.0.5

### Patch Changes

- Updated dependencies [53d80be]
  - akanjs@4.0.5

## 4.0.4

### Patch Changes

- Updated dependencies [76f396f]
  - akanjs@4.0.4

## 4.0.3

### Patch Changes

- ffbae4e: An `export *` in a comment no longer hides where a guard is declared.
- Updated dependencies [ffbae4e]
  - akanjs@4.0.3

## 4.0.2

### Patch Changes

- Updated dependencies [e9f477a]
  - akanjs@4.0.2

## 4.0.1

### Patch Changes

- Updated dependencies [b9eba2b]
  - akanjs@4.0.1

## 4.0.0

### Patch Changes

- 07596d5: The Akan.js VS Code extension (`akanjs.akan`) is the formatter for TypeScript and JSON, through `bun fmt`, and shows what the untyped `bun lint` pass finds in a file when it is opened or saved. It needs Bun 1.5 or later (`akan.bunPath` names one that is not first on `PATH`), does neither in an untrusted workspace, and never reads an env file. `akan.format.enabled` and `akan.lint.enabled` turn each off. The Biome extension is not used.
  - `@akanjs/language` takes `typescript` `>=5.0.0 <7`: TypeScript 7's package exports no compiler API, and the range admitted a version it crashed on.

- Updated dependencies [07596d5]
  - akanjs@4.0.0

## 3.5.0

### Minor Changes

- 2eccc94: The language server and the editor extension read the module convention from `akanjs/common`'s `moduleConvention`, the owner `akan sync`, `akan doctor` and `akan lint` read: which `lib/` folder is a database module, a service or a scalar, which files each kind owns, and which files are generated. `@akanjs/language` exports `WorkspaceIndexHost`, which both run on, and the extension skips every dot directory when it indexes a workspace, as the language server does, not only `.akan`.

### Patch Changes

- Updated dependencies [2eccc94]
  - akanjs@3.5.0

## 3.4.0

### Patch Changes

- Updated dependencies
  - akanjs@3.4.0

## 3.3.0

### Patch Changes

- Updated dependencies [0c6dc44]
  - akanjs@3.3.0
