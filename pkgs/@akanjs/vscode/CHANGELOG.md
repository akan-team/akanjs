# @akanjs/vscode

## 0.2.2

### Patch Changes

- @akanjs/language@3.5.2

## 0.2.1

### Patch Changes

- @akanjs/language@3.5.1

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
