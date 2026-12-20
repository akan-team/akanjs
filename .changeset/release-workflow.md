---
"@akanjs/cli": patch
"@akanjs/devkit": patch
"@akanjs/code": patch
"akanjs": patch
---

`@akanjs/devkit` and `@akanjs/code` are published without their own tests. Each shipped its source folder as it was: devkit carried 278 test files, 82 lint-rule fixtures under `lint/__fixtures__` and the helpers in `test/`, and `@akanjs/code` 46 test files and its `bunfig.toml`. The devkit tarball goes from 1,101 files and 14.1 MB unpacked to 732 and 11.2 MB, `@akanjs/code` from 159 files and 1.13 MB to 110 and 0.68 MB. `akanjs` loses one recorded fixture a test read. No entry of an `exports` map changes, and the sample tests a scaffold writes from `templates/` are still there.

- **`akan build-package`**, for a package with no `build.ts`, leaves out `*.test.*`, `*.spec.*` and `*.fixture.*` files, every `__fixtures__` folder, `bunfig.toml`, and a top-level `test/` folder unless the package's `exports` name a file in it. `templates/` is copied whole.
- **`akan verify-dist-package`** fails when a tarball holds such a path, and when a file it ships imports one.
