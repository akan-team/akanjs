---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Native apps, four corrections. A phone or desktop app has them from its next build; an update of the web bundle alone does
not bring them.

- **iPhone and Mac apps speak the app's languages.** What the system draws inside the app, such as the buttons of `alert()`,
  `confirm()` and `dialog.confirm()` and a Mac's file dialog, was in English on every device. The build now tells the system
  the app's `i18n.locales`, its default first, so these follow the device's language. Languages you name yourself in the
  app's Info.plist entries stand instead of that list.
- **A daily or weekly reminder keeps its hour in another time zone.** On Android, Windows, Linux and the web, nine in the
  morning in Seoul became five in the afternoon in Los Angeles, on every day after. Android sets the reminder again as soon
  as the zone or the clock changes, a desktop app within ten seconds and a page within a minute. Reminders an earlier
  version scheduled go on: each keeps the local time it had where the device is when the new version first starts.
- **`release-ios` can be told which certificate and profile to use.** `AKAN_NATIVE_IOS_IDENTITY`, `AKAN_NATIVE_IOS_PROFILE`,
  `AKAN_NATIVE_IOS_WIDGETS_PROFILE` and `AKAN_NATIVE_IOS_TEAM` name them, for a Mac with several of one team; `start-ios` on a
  phone reads them too. `build-android`'s warning about the debug key no longer names variables that no command reads.
- **A release build keeps its debug symbols.** A `symbols` folder beside the output holds the dSYMs, the PDB or `.debug` file
  of the desktop shell, and R8's `mapping.txt`; the build prints its path. Nothing uploads it, and the next build replaces
  it, so keep the folder with every release: without it a native crash report shows addresses only.

API-compatible: `app.locales` and `BuildResult.symbols` are new and optional in `akanjs/native/config` and `akanjs/native/api`.
