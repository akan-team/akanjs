---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan build-desktop <app> --package pkg` makes a package beside the Mac app that a company's device management installs.

- It puts the app into /Applications and nowhere else, also on a Mac that has a copy of it in another folder. The app
  belongs to the administrator there, so the next `.pkg` updates it: the `updates` plugin asks no server, and
  `app.getInfo().packagedAs` is `"pkg"`. An app that is open meanwhile asks to be restarted. People who download the
  app get the `.dmg` as before.
- With `--sign true` the package is signed too, by a certificate of its own, a Developer ID Installer. Name it in
  `AKAN_NATIVE_MACOS_INSTALLER_IDENTITY`, or in `AKAN_NATIVE_MACOS_INSTALLER_CERTIFICATE` with its `_PASSWORD`.
  `--notarize true` notarizes the package as well.

API-compatible: `macos.pkg` and `macos.pkgSigning` of `akanjs/native/api` are new and optional, and `packagedAs` may be `"pkg"` only in an app built with them.
