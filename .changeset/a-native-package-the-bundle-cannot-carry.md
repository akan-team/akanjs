---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan build` stops at a package whose native file the server bundle left behind:

- A bundled package that holds a `.node` file, a shared library or a program, or gets one from a per-platform package of
  its `optionalDependencies`, and works out the path as it runs, was built green and failed at its first call in the
  image. The build (and `akan verify`) now stops, naming the package, the file that imports it and the `externalLibs`
  line for the config of the app or library that file belongs to. If the workspace does not declare the native package
  itself, the line names the declared package that brings it.
- Nothing changes for a package `externalLibs` already lists, for a `.node` file the code names in a plain `require`,
  which the bundler copies, or for a package no code of the bundle uses.
- A package that also works without its native file is stopped at too: listed in `externalLibs`, the image installs it
  with that file.
