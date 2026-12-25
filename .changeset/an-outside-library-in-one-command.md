---
"@akanjs/native": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
"akanjs": patch
---

An outside Android library takes one command, and a few things around it are looked after:

- `akan add-native-library <group:artifact:version> <app|lib>` writes the library into a native plugin, makes the plugin when it is missing, and locks it. `--plugin` names the plugin and `--repository` the vendor's Maven address. Stopped halfway, or when an app cannot be locked, it leaves every file as it was. In a lib it first says which apps get the library.
- `native.values` holds texts such as a vendor's key. The build puts them into the plugins' `infoPlist`, `entitlements`, `applicationXml` and `manifestXml` and into the libraries' own manifests, and stops when one is missing.
- A lib's native plugin that brings an outside library ships on Android only in an app that names it in `native.plugins`.
- `akan lock-native` prints the vulnerabilities osv.dev lists for the libraries. They stop nothing. `--no-audit` or `native.audit: false` sends osv.dev nothing.
- `akan verify` says when `native/native.lock.json` no longer fits the plugins, as `akan.native-lock`.
- An Android build's `bundle.json` lists the versions of its libraries, and `akan-native compat` names those that changed.

API-compatible: `native.values` and `native.audit` are new optional settings.
