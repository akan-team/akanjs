---
"@akanjs/native": minor
"@akanjs/devkit": minor
"akanjs": patch
---

One owner for each fact about a native app's config: the permission table (plugin, Info.plist keys, Android permissions and features, default usage text), the default plugin set, the plugins a feature implies, the default file names, the carried server's restart and watchdog rules and the default Content-Security-Policy now live in `@akanjs/native`, and `akan` reads them from `akanjs/native/config` (`APP_PERMISSIONS`, `appPermissionSettings`, `usagePlistKeys`, `BASE_PLUGINS`, `appPlugins`, `folderFileName`, `serverPolicyOfSetting`, `APP_CSP`, `appCsp`, `API_VERSION`). An app built through `akan` gets the same native config as before.

`@akanjs/devkit` no longer exports `toIosInfoPlistUsageDescriptions` (use `usagePlistKeys` from `akanjs/native/config`), and `NativeConfig` loses `basePlugins`, `defaultCsp`, `builtinContributions`, `webPermissions` and `fileNameOf` (`BASE_PLUGINS`, `APP_CSP`, `APP_PERMISSIONS` and `folderFileName`). `NativeApi.minimumVersion` is no longer written by hand: it is the minor of the build API the devkit was released with.

In an `akan-native.config.ts`, a web permission set to `true` (`permissions: { camera: true }`) now shows the same default text an `akan` app shows, with the app's name in it ("Notes requires access to the camera to take photos." where it read "Use the camera."). Write the text you want as the value to keep your own.

The generated `akanjs/client/native/<plugin>` files and their `exports` entries come from `bun pkgs/@akanjs/native/scripts/akanjs-shims.ts`; add `--check` to fail when one is stale.
