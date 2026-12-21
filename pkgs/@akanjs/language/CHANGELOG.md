# @akanjs/language

## 3.5.2

### Patch Changes

- Updated dependencies [dda5824]
  - akanjs@3.5.2

## 3.5.1

### Patch Changes

- Updated dependencies [10387e1]
- Updated dependencies [32a381e]
  - akanjs@3.5.1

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
