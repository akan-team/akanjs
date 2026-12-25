---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan install-library` over an earlier copy takes away the files the new release no longer has. They stayed behind, so an app with the `shared` library of 4.0.0 neither verified, built nor started after the upgrade to 4.0.1. A file that was edited here stays and is named, and so is every such file of a copy without a stamp of its release.
