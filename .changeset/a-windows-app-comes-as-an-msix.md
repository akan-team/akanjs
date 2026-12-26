---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan build-desktop <app> --package msix` makes a package beside the Windows app, for the Microsoft Store or a company's device management.

- Name the app in `native.desktop.msix`: `{ identity, publisher }`, as Partner Center shows them under Product identity.
  The Store signs the package. Outside the Store `--sign true` signs it, and `publisher` is the subject of your
  certificate.
- The next `.msix` updates such an app: the `updates` plugin asks no server, `updates.isSupported()` is false for
  `download`, `apply` and `setChannel`, and `app.getInfo().packagedAs` is `"msix"`.
- Links, `autostart` and notifications work as in the installed app. A click on a notification also starts an app that
  was closed, which the setup program's app does not do yet.
- Windows removes what the app wrote to AppData together with the app.

The `-setup.exe` and an app that is not built with `--package msix` stay as they were.

API-compatible: `desktop.msix` and `windows.msix` of `akanjs/native/api` are new and optional, and `packagedAs` may be `"msix"` only in an app built with them.
