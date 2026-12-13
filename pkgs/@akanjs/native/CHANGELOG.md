# @akanjs/native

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
