---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan build-desktop <app> --package deb` makes a package for Debian and Ubuntu beside the Linux app.

- It installs the app for every user of the computer and brings WebKitGTK and GTK with it. The package asks for the C
  library of the computer that built it, so build on the oldest system you support.
- Its package manager updates it. The `updates` plugin asks no server there: `check()` finds nothing, and `download()`
  and `apply()` are refused. A page hides its update button when `app.getInfo().packagedAs` is set.
- `desktop.publisher` is the package's maintainer. A signed Windows build now warns when it is not set, because the
  Microsoft Store refuses a setup program without a publisher.

API-compatible: `packagedAs` of `app.getInfo()` and `linux.deb` of `akanjs/native/api` are new and optional.
