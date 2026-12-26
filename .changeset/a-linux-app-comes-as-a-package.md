---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan build-desktop <app> --package deb` makes a package for Debian and Ubuntu beside the Linux app.

- It installs the app for every user of the computer and brings WebKitGTK and GTK with it. The package asks for the C
  library of the computer that built it, so build on the oldest system you support.
- Its package manager updates it. The `updates` plugin asks no server there: `check()` finds nothing, and
  `updates.isSupported()` is false for `download`, `apply` and `setChannel`, so a page can hide its update button.
  `app.getInfo().packagedAs` is `"deb"`, for the text beside it.
- An upgrade replaces the files under an open app. A page it can no longer load then says that a new version is
  installed, with a button that restarts the app. An app with `desktop.recovery: "reload"` restarts by itself.
  `app.getInfo().replacedBy` names the new version, for a notice of your own.
- A person who ran the AppImage before gets the package's app in the menu, for its links and at login.
- `desktop.publisher` is the package's maintainer. A signed Windows build now warns when it is not set, because the
  Microsoft Store refuses a setup program without a publisher.

API-compatible: `packagedAs` and `replacedBy` of `app.getInfo()`, `linux.deb` of `akanjs/native/api` and two words of
the base dictionary are new, and nothing has to name them.
