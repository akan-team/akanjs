---
"@akanjs/native": minor
---

`akan-native dev` is now a command line over the build API's `dev`, in both its modes. The build API is 0.16.0: `dev` takes the web platform, `hmr: false` for a session without the dev gateway (it returns a `LiveDevSession` whose `update()` rebuilds the web files and live-reloads the page on the web, swaps them into a running desktop app, and builds, reinstalls and relaunches on iOS and Android), `watch` to rebuild on a change under the app folder, `reloadConfig`, `port`, `envTypes`, `onBuilt`, `onServerLine`, `ios.device` and the build targets `android`, `windows`, `macos`, `linux` and `arch`. Existing `dev` calls build and launch as before; their log gains one step line naming the dev server or upstream.

The command line prints the same lines with the same exit codes, with these differences: the app's name line comes once, before the dev server starts, instead of on every rebuild; `--device` and `--avd` now pick the simulator or emulator in the live-reload mode too; `--hmr` with a paired iPhone given by `--device` turns on `--lan` by itself, as the API already did; and a missing LAN address reads `lan: …` instead of `--lan: …`.

The iOS and Android shells check base64 with one helper each (`AkanNativeBase64`), used by the update envelope and the filesystem, file-picker, http and sqlite plugins; on Android an envelope whose base64 the decoder still refuses is now an `encoding` verdict instead of an exception.
