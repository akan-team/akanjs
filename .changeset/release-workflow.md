---
"@akanjs/cli": patch
"@akanjs/devkit": patch
"@akanjs/code": patch
"akanjs": patch
---

`@akanjs/devkit` and `@akanjs/code` are published without their own tests. Each shipped its source folder as it was: devkit carried 278 test files, 82 lint-rule fixtures under `lint/__fixtures__` and the helpers in `test/`, and `@akanjs/code` 46 test files and its `bunfig.toml`. The devkit tarball goes from 1,101 files and 14.1 MB unpacked to 732 and 11.2 MB, `@akanjs/code` from 159 files and 1.13 MB to 110 and 0.68 MB. `akanjs` loses one recorded fixture a test read. No entry of an `exports` map changes, and the sample tests a scaffold writes from `templates/` are still there.

- **`akan build-package`**, for a package with no `build.ts`, leaves out `*.test.*`, `*.spec.*` and `*.fixture.*` files, every `__fixtures__` folder, `bunfig.toml`, and a top-level `test/` folder unless the package's `exports` name a file in it. `templates/` is copied whole.
- **`akan verify-dist-package`** and `verify-akan-publish-packages` fail when a tarball holds such a path, and when a file it ships imports one.

A stable release is published by the `npm-publish` workflow, dispatched on `main`, with npm provenance, the `v<version>` tag and a GitHub release. For maintainers of the framework repository:

- **`akan deploy-akan --registry npm` no longer publishes.** It asked for a confirmation and `npm login` on the maintainer's machine and published without provenance. It now refuses and names the workflow; `--pack-to <dir>` still packs what the workflow publishes. The `npm login` step and the dispatch of the editor-extension release moved to the workflow, and `--yes` only skips the confirmation of a local-registry publish.
- **A stable release packs the version the packages carry,** not the next free patch on the registry, and refuses a dirty or unpushed tree, a changeset left in `.changeset`, packages on different versions, a version npm already has, and a missing changelog entry. `--pack-to` also writes that entry as `release-notes.md`.
- **`akan deploy-akan --registry local`** takes a release version only from a clean and pushed tree. `--prerelease <id>` publishes a test build of any tree, as before.
- **`akan check-release`** is new: it runs the stable-release checks alone and prints the version and commit that can be released.

`@akanjs/devkit`'s API-report policy passes a release branch: when `package.json` moves the package a minor or a major above the merge base and its `CHANGELOG.md` has that version's entry, a removed or changed declaration needs no changeset still in the tree. `ApiPolicyVerdict` gains `released`, the version or `null`, and `ChangesetBump.between(before, after)` reads the bump between two release versions.
