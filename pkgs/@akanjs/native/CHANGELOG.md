# @akanjs/native

## 0.5.3

### Patch Changes

- ffbae4e: These reach people with the next store build or installer, not with a web update.
  - New for phones: work with the screen off (sound, transfers, recordings, tracks, places, schedules and `background.ts`), shares and files from other apps, shortcuts on the icon, buttons and answers in notifications, guarded secrets, printing, and Bluetooth, NFC and health data as previews. A Bluetooth device can be kept while the phone is in a pocket.
  - New for desktops: pushes from your own server, Bluetooth as a preview, shares and guarded secrets on the Mac, files that open with the app, PDFs and raw bytes for a printer.
  - An app gets the native code only of what its config names.
  - A global shortcut holds `CmdOrCtrl`, `Cmd`, `Ctrl` or `Alt`, or is a function key from `F1` to `F20`. Any other answers `INVALID_ARGS`.
  - On Windows, a click on a notification opens the app after it quit, and a local notification shows while the app is closed. A text over what Windows takes is cut to fit, characters that are no text are left out, and one refused notification keeps no other from showing.
  - A Windows or Linux app whose new version no longer has `local-notifications` shows none of its reminders any more.
  - On Linux, a notification shows `<`, `>` and `&` in its body as they were written.
  - On macOS, `geolocation`, `haptics` and `contacts` work, a hidden external view answers `capture`, and the app's own page keeps its native calls once it has opened one. While the system asks about notifications, no part of the app reads "denied".
  - `camera.saveToGallery` writes the photo into the Pictures folder on every desktop. `share` says `UNSUPPORTED` at once on a Windows before Windows 11 22H2.
  - A dialog on Windows is drawn by the app where Windows fails to, and one whose call was cancelled goes.
  - On Linux, a page that shows the camera no longer freezes now and then as it loads again. In your own code call `stop()` on the tracks before you clear the video's `srcObject`.
  - An open print dialog on Linux holds no other window up. On macOS and Linux it closes when its call is taken back.
  - In an Android app, `remove` and `clear` of `secure-storage` hold on a phone whose storage is full, or fail with an error.
  - A link or a file brings a desktop app's window to the front when it was hidden or minimized.
  - An app saves into the file its user opened or picked, with `documents`. An app installed before this answers `false` to `documents.isSupported("save")`.
  - A push shows its picture on an iPhone once the app has an App ID and a profile for `<appId>.notifications`. Without them the build warns and goes on. Pushes and reminders play a sound of `native.sounds`.
  - On iOS 26, the photo picker of `camera`, the share sheet and the screens of `filePicker` wait for a screen that is still opening. They failed with `INTERNAL`, and the choice reached nobody.
  - `background.run` of the plugin takes a kind and an event, as the one of `akanjs/client` does, and is refused with `NOT_FOUND` for a schedule that `background.ts` does not have.

## 0.5.2

### Patch Changes

- e9f477a: These reach people with the next store build or installer, not with a web update.
  - An update that was closed or ended in its first moments is tried again, up to three starts, before the app gives it up for good.
  - A desktop app updates itself whatever alphabet the names of its files are written in. On Windows, an app installed before this version whose files have such names still fails the first update on a PC set to another language: publish one release without them first.
  - An Android app gets every part of the libraries its plugins bring: the files under `assets/`, the plain files inside a JAR, and components your app and a library both declare, written once. A build stops, and says why, where the app would fail later. A release build follows a change of `android.proguard`.
  - The SHA-256 of every pinned Android library is checked each time it is used, not only when it is downloaded.
  - A plugin can name outside libraries under `android.maven`, `ios.swiftPackages` and `ios.xcframeworks`, and one behind a login with `AKAN_NATIVE_LOGIN_<HOST>`. It can hand its library three more calls from the system: `launched`, `claimsLink` on iOS too, and `onActivityResult`.
  - A method listed under `"optional"` in `native-plugin.json` does not cut installed apps off from web updates.
  - The `sqlite` plugin works on Android 10 to 14, over the phone's own SQLite. On every Android, a query that finds no rows answers with its columns, and a comment before a `PRAGMA` no longer hides it.
  - On Linux, a page can use the camera and the microphone with WebKitGTK 2.44 too, share the screen through the desktop's own dialog, and read the location. A muted `<video>` shows the camera with WebKitGTK 2.54. With 2.52, a camera that gives uncompressed pictures shows nothing, and `play()` never ends: set a time limit on it.
  - On macOS, `print()` in a frame inside the page opens the print sheet with that frame alone, text or a link dragged onto a window no longer ends the app, and `setDecorations(false)` no longer ends it for a window created with `activates: false`.
  - On Windows, a frameless window keeps its minimum size, and one that goes full screen while maximized leaves no gap.
  - `releaseFile` on a desktop deletes a copy the app made for the page. A person's own file is never deleted.
  - The iOS shell reads no clock that needs an entry in the app's privacy manifest.
  - The desktop shell builds with `tao` 0.37.3 and `objc2` 0.6.5.

## 0.5.1

### Patch Changes

- b9eba2b: These reach people with the next store build or installer, not with a web update.
  - iPhone and Mac apps speak the app's `i18n.locales` in what the system draws, such as the buttons of `alert()`.
  - A daily or weekly reminder keeps its hour in another time zone.
  - An Android app follows a tapped push once, keeps a push token that was renewed while no page was open, and answers `INTERNAL` for a file too large for its memory, where it closed. The camera's permission type gains `"prompt-with-rationale"`.
  - An event that a call causes at once, such as `change` of `screen-orientation` right after `lock()`, reaches a page that listens for it.
  - A phone downloads an update's files four at a time, tries a failed one three times, and goes on from what it has. `updates.check()` and `updates.download()` reject with `retryable: true` for a lost line.
  - `updates.getState()` reports the app's build time as `sequence` while the app runs its own bundle, where it reported 0.
  - A desktop update killed while it is put in place leaves an app that starts, on macOS and Linux, and an app on a channel that went back drops the withdrawn release it had downloaded.
  - What a desktop app's child processes and its carried server started ends with the app. The carried server puts a running job back into its queue before it stops.
  - `akan publish-update --republish` rolls back the channel of any desktop OS from any computer that holds the key.
  - An app installed on Linux with `install.sh` keeps its menu entry, name and icon through an update and hides no other program's icon. `uninstall.sh` closes an open copy first.
  - The sqlite plugin refuses a statement that does not begin with a word, with `NOT_ALLOWED`. White space, comments and empty statements before it are fine. `VACUUM` takes no name but `main` and `temp`.
  - On macOS, `localNotifications` answers `prompt` while the system's question is on screen, where it answered `denied`.
  - A release build keeps its debug symbols in a `symbols` folder beside the output. Keep it with every release.
  - `release-ios` takes `AKAN_NATIVE_IOS_IDENTITY`, `AKAN_NATIVE_IOS_PROFILE`, `AKAN_NATIVE_IOS_WIDGETS_PROFILE` and `AKAN_NATIVE_IOS_TEAM`, for a Mac with several certificates.
  - A desktop app that crashes on macOS keeps the crash on the computer. The Bun runtime inside it sent a report to Bun's own service: Bun's version, the kind of system, which of Bun's features ran, addresses in its code and, when Bun itself gave up, the message it gave up with. The carried server no longer sends it either, on Windows as well, but a Windows app itself still does unless `BUN_ENABLE_CRASH_REPORTING=0` was set before it started. A value you set yourself stays.
  - The desktop shell builds with `cookie` 0.18.3 and `url` 2.5.9.

## 0.5.0

### Minor Changes

- 07596d5: `akan-native doctor` expects Bun 1.5.0, and the Linux test image installs it.
  - A desktop release packed on a Mac for Linux or Windows holds the app's files alone. macOS marks every file a process writes with an extended attribute, and its `tar` stored a `._<name>` entry for each, so the archive carried a `._<App>` file beside the app folder; a Mac's own release already left them out.

## 0.4.0

### Minor Changes

- 2eccc94: One owner for each fact about a native app's config, `akan-native` as a command line over the build API, and one base64 rule in every shell.
  - **Config.** The permission table, the default plugin set, the plugins a feature implies, the default file names, the carried server's restart and watchdog rules and the default Content-Security-Policy live here, and `akan` reads them from `akanjs/native/config`. In an `akan-native.config.ts`, a web permission set to `true` (`permissions: { camera: true }`) shows the default text an `akan` app shows, with the app's name in it; write the text you want as the value to keep your own.
  - **Build API 0.16.0.** `akan-native build`, `run`, `test`, `dev` and `update publish` build through the API's `build`, `run` and `dev`. `build` takes `android`; `run` takes `android`, `windows`, `macos`, `linux`, `arch`, `startPath`, `ios.device`, the web server's `port`, `hostname` and `onReady`, and `onBuilt`, and its result names the installed `appId`; `dev` takes the web platform, `hmr: false` (a `LiveDevSession` whose `update()` rebuilds and reloads), `watch`, `reloadConfig`, `port`, `envTypes`, `onBuilt`, `onServerLine`, `ios.device` and the build targets. The `AKAN_NATIVE_IOS_*` and `AKAN_NATIVE_ANDROID_*` signing variables are read by the command line and passed as options (`iosSigningFromEnv`, `androidSigningFromEnv`).
  - **Command line differences.** `akan-native-env.d.ts` is written before the web build; the app's name line comes once, before the dev server starts; `--device` and `--avd` pick the simulator or emulator in the live-reload mode too; and `--hmr` with a paired iPhone given by `--device` turns on `--lan` by itself.
  - **Removed subpaths.** `@akanjs/native/core/protocol`, `core/kernel`, `core/contract`, `desktop/dispatcher` and `desktop/delta`: import from `@akanjs/native/core` and `@akanjs/native/desktop`.
  - **Base64 and arguments.** The filesystem, file-picker, sqlite and http plugins, the toast, haptics, share and local-notifications argument checks and the update kernel share one argument and base64 module: the standard alphabet, padding optional, no whitespace. On Android an update envelope whose base64 the decoder refuses is an `encoding` verdict instead of an exception.
  - **Signing.** The iOS and macOS builds sign with `/usr/bin/codesign` and look identities up with `/usr/bin/security`, not the first one on `PATH`: a conda environment's `codesign` refuses `--timestamp=none`, so `akan build-ios` failed at signing there. A macOS `signing.identity` may be given without its team suffix, and a missing one lists the identities the keychain has.
  - **Dev on a phone.** The dev gateway behind `akan start-ios` and `akan start-android` passes the dev server's compression through (brotli on iOS, gzip on Android): a real iPhone pulled a 46 MB dev bundle plain and sat on a black screen for about a minute after the splash.
  - **Language.** The CSR shell a build writes carries the app's default locale in `<html lang>`, where it said `en` whatever `i18n.defaultLocale` was.
  - **Self-test.** The sample's self-test checks bytes over the bridge on every platform, and the macOS web-process check ends the page's process with a SIGKILL to its pid, which macOS 26 reports as a crash: `akan-native test macos` hung there until its timeout.

## 0.3.0

### Minor Changes

- The shells draw widgets, Live Activities and Control Center controls from templates the page stores, and an app's floor is iOS 18.4 and Android System WebView 122.
  - **Floors.** The iOS minimum is 18.4 (`MinimumOSVersion`, the Swift target and the asset catalog; it was 16.0), and `android.minWebViewVersion` defaults to 122 and takes no lower value (it was 94). akanjs's page code uses iterator helpers, which older WebViews lack, so an app there drew its sign-in screen and nothing past it.
  - **iOS widgets.** A target's `widgets` adds a widget extension (`PlugIns/Widgets.appex`) offering each kind in the gallery, in the sizes `small`, `medium`, `large`, `circular`, `rectangular` and `inline`. The app and the extension share the App Group `widgets.appGroup`, by default `group.<appId>`; a device build needs the group on both App IDs and a profile for the extension (`signing.widgetsProvisioningProfile` or `AKAN_NATIVE_IOS_WIDGETS_PROFILE`). A node of a type an older extension does not know draws nothing.
  - **Live Activities.** `widgets.liveActivities: { kinds }` adds lock screen and Dynamic Island activities, started, updated and ended from the page or by push (`pushToken`, `pushToStartToken`). An activity carries only its data, at most 4 KB as JSON, and takes one of the extension's ten places.
  - **Android.** `widgets.kinds` declares one home screen widget per kind, drawn as RemoteViews, with `requestPin` asking the launcher to place one. A Live Activity runs as an ongoing notification from the template's `android` section, promoted to a Live Update on Android 16 where the device has them on. A plugin manifest may name an `android.res` folder, merged into the app's resources.
  - **Buttons and controls.** A `button` node's tap reaches the page as the `widget` plugin's `action` event even when the app was not running, and a `toggle` flips its data path at once. On iOS 18 `widgets.controls` adds Control Center, lock screen and Action button controls; the build writes the App Intents metadata the extension needs.

  - **Windows build hosts.** An Android library (AAR) unpacks, where every entry was refused as leaving its folder; a `web.build` command that holds double quotes reaches `cmd.exe` as written; and an aborted build ends the command `cmd.exe` started, not `cmd.exe` alone.

  **Upgrading.** Rebuild the app. A config that sets `android.minWebViewVersion` below 122 is refused; an app without `widgets` builds as before, without the extension or the plugin.

## 0.2.0

### Minor Changes

- 0c6dc44: An external view opens only the origins the app's config lists, and the iOS and Android shells leave the keyboard to the page.
  - **External view.** A view opens only origins named in `native.desktop.externalView.allowOrigins`; `evaluate` and `initScript` need `externalView.evaluate: true` and `sendKey` needs `externalView.sendKey: true`, both off by default. Origins compare exactly, with no wildcards, and the desktop shell checks this itself on macOS, Windows and Linux. A plugin manifest's `scope` can say `required: true`, so every grant of the plugin stays within its `defaultScope` unless the grant gives its own `allow`.
  - **Keyboard.** In keyboard mode "none" the iOS shell takes the keyboard notifications away from WKWebView, and the Android shell hands the WebView its insets with the keyboard taken out. Both tell the page through `__AKAN_NATIVE__.keyboardAvoidance = "page"` and report the keys' overlap and animation, so the page ends its content at the keys instead of being panned.
  - **Dev builds.** The native config takes `ios.debugAppIdSuffix`, `ios.debugAppNameSuffix` and `android.debugAppNameSuffix`: a debug build installs as `<appId>.debug` beside the store app and reads "<appName> Dev".

  **Upgrading.** An app that lists `external-view` opens no view until its config names the origins. An app built with the akan-native CLI's own config grants `{ identifier: "external-view:default", allow: [{ origin: "https://board.example" }] }`, with `"external-view:allow-evaluate"` and `"external-view:allow-sendKey"` for those calls.
