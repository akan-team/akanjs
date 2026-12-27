---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A file opened with a desktop app opens the page `native.incoming` names, as on a phone. Before, the app came up on its first page
and the file waited for somebody to go there.

`akan start-desktop`, `akan build-desktop`, `akan start-android` and `akan build-android` look first at what the computer
lacks and name all of it at once, with the command that installs it: Rust and the Linux packages, the Android SDK's
packages with the path of its `sdkmanager`, a JDK, a device. Before, each was found on its own, some of them minutes into
the build and in a compiler's words. The Android SDK is also found in `~/Android/Sdk`, where Android Studio puts it on
Linux.

`akan start-desktop` ends when the app's window is closed, and with an error when the app crashed; it went on until
Ctrl+C. A first start, which compiles the app's shell, says which step it is in. Without a screen it says so and names
`xvfb-run`.

A native build refuses a `schedule` handler that runs more often than every 15 minutes before its web build, and prints
each warning once. A call to a plugin the app was not built with says that this may be the reason, not only that the
platform lacks it.

API-compatible: `checkToolchain` of `akanjs/native/api` takes the desktops too, and `arch`, `installer` and `launch`.
