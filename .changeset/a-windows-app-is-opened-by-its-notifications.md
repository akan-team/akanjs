---
"akanjs": patch
"@akanjs/native": patch
---

On Windows, a click on a notification opens the app after it quit, as on a Mac: the page gets the same event as while it
runs, once. This holds for pushes and for `akanjs/client/native/local-notifications`, in an app from the setup program or
a plain folder as in an `.msix`. A click also brings the window of a running app to the front.

A local notification set for later now shows on Windows while the app is closed, and a cancelled one does not. Windows
keeps the next 32 of a repeating one, counted from when the app last ran. One that came due while the PC was off shows at
the next start of the app, as before.

The app writes what Windows needs for this for its own user, at each start; the uninstaller removes it, with the reminders
Windows still holds. An app without notifications gets nothing new. After you delete an app that was only a copied folder,
Windows still shows the reminders it holds. An app started as an administrator hears clicks only while it runs, as before.

Linux stays as it was: notifications and clicks come while the app runs.

People get this with the next release of the desktop app.

API-compatible: no name or argument changed.
