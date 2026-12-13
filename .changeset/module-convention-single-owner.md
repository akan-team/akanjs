---
"akanjs": minor
"@akanjs/devkit": minor
"@akanjs/language": minor
"@akanjs/vscode": minor
---

The module convention — which `lib/` folder is a database module, a service or a scalar, which role and UI files each
kind owns, and which files are generated — now has one owner, `akanjs/common`'s `moduleConvention` exports
(`moduleKindOfLibDir`, `modulePathOf`, `moduleRoleOf`, `generatedFileGlobs`, `isGeneratedFile` and the rest), and
`akan sync`, `akan doctor`, `akan lint`, the workflows, the language server and the editor extension read it instead
of a copy each. One layout check feeds sync, doctor and the quality scan, so the three report the same entries.

What you can see change:

- `akan lint` no longer reports `akan.file.recommended-max-lines` or `akan.file.abstract-max-lines`; the structure
  budget (`akan.size.file`) already holds both a source file and a `*.abstract.md` to their limits.
  `akan.file.max-lines` counts lines as the budget does. Drop the two ids from any script that filters on them.
- `akan lint` reports four new layout rules that `akan sync` already refused: `akan.layout.lib-internal-folder`,
  `akan.layout.lib-migration`, `akan.layout.module-folder` and `akan.layout.module-file`. A root-layout warning is
  now one per entry, on the entry's own path (`apps/demo/base`), with the message sync prints.
- A `lib/__name/` folder other than `__scalar` is no longer scanned as a scalar by `akan lint`; it is reported as
  `akan.layout.lib-internal-folder`.
- `akan doctor` reports the same layout entries under `lib-facet-file`, `lib-internal-folder`, `lib-migration`,
  `module-folder`, `module-file` and `module-ui-file`, beside the `app-root-unknown-entry`, `lib-root-unknown-entry`
  and `facet-index-shadowed` codes it already had.
- The generated-file list in `akan context` and the agent guide now names a lib's `client.ts`, `server.ts` and
  `index.ts` and the `plugin/index.ts` barrel; run `akan agent install` to refresh the guide. `lib/option.ts` is not
  on it: it is scaffolded once and yours to edit.
- The quality scan's `scannedFiles` no longer counts `*.abstract.md` files.
- The editor extension skips every dot directory when it indexes a workspace, as the language server does, not only
  `.akan`. `@akanjs/language` exports `WorkspaceIndexHost`, which both now run on.
- A scan with `refresh` rescans the libs the app or lib depends on, and a process that scans two workspaces keeps
  their apps and libs apart. `LibInfo.libInfos`, `LibInfo.loadedLibs` and `AppInfo.appInfos` are gone from
  `@akanjs/devkit`; read a workspace's libs with `LibInfo.infosOf(workspaceRoot)`, and pass the workspace root to
  `LibInfo.getSortedLibIndices`.
- `isScannedRootEntry` is gone from `@akanjs/devkit`'s workspace layout; use `LayoutCheck.run`.
