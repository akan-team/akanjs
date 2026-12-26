---
"@akanjs/native": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
"akanjs": patch
---

An app's own native plugin can use a Swift package that ships source, as most login SDKs do:

- `akan add-native-library` and `akan lock-native` take it as they take a package of finished frameworks. The lock names the commit and one SHA-256 for all of its files, and the same for every package it needs.
- Xcode builds it at the first build that needs it, for the simulator and for an iPhone, and the result is kept until the lock or Xcode changes. The build uses the locked files alone and fetches nothing else.
- Its resources and its privacy manifest go into the app.
- A package with a macro, a build plugin, a dynamic library or a Git submodule is refused by `akan lock-native`, which says why.

API-compatible: `packages[].isSource` in the report of `lockLibraries` is a new field that callers read.
