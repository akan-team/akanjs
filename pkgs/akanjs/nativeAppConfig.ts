import type { AkanNativeConfig } from "@akanjs/native/config";

export type NativeEnv = "local" | "debug" | "develop" | "main";
export type NativePermission =
  | "barcode"
  | "bluetooth"
  | "camera"
  | "contacts"
  | "location"
  | "microphone"
  | "nfc"
  | "push"
  | "speech";
export type NativeBackground = "audio" | "bluetooth" | "location" | "places" | "recording" | "schedule" | "transfers";

export type AkanNativeValue = string | number | boolean | AkanNativeValue[] | { [key: string]: AkanNativeValue };

/**
 * One bundle id, or one per platform, for an app whose store listings already carry different ids. A platform without
 * its own takes `default`.
 */
export type AkanNativeAppId =
  | string
  | { default?: string; ios?: string; android?: string; macos?: string; windows?: string; linux?: string };

export interface AkanNativeDeepLinks {
  /** Custom URL schemes the app opens (`board://…`). */
  schemes?: string[];
  /** Hosts whose https links open the app: universal links (iOS, `ios.teamId`) and app links (Android). */
  domains?: string[];
}

/**
 * Where an installed app looks for newer releases of itself (the native runtime's updates plugin): the whole app on a
 * desktop, the web bundle on a phone. `akan publish-update` writes and signs a release with a key on this machine;
 * `akan pack-update` writes an unsigned pack, a phone's web bundle or a desktop app's archive, for whoever holds the
 * key to sign.
 */
export interface AkanNativeUpdatesConfig {
  /**
   * A static base URL, https in a release build, with no query: `<url>/<os>-<arch>/<channel>/app.json` (desktop) or
   * `<url>/<platform>/<channel>/<nativeApi>.json` (a phone's web bundle, one envelope per binary generation).
   */
  url: string;
  /**
   * The keys a binary trusts, raw 32-byte Ed25519 public keys in base64 (`akan update-keygen` prints one), 1 to 3:
   * the online signing key first, offline spares after it, since a key may revoke only keys listed before it. A phone
   * and a desktop app trust all of them; only a desktop app built before protocol v2 (akanjs 3.1.1) trusts the first.
   */
  publicKeys?: string[];
  /** The one-key form of `publicKeys`, never beside it: a target overriding native.updates' keys keeps its form. */
  publicKey?: string;
  /**
   * keyIds every release revokes (`akan update-keygen` prints a key's), kept here so a release published from a
   * fresh checkout still revokes them; `akan publish-update --revoke` starts a revocation. A key may revoke only keys
   * listed before it in publicKeys, so a release is signed with one listed after them.
   */
  revokedKeys?: string[];
  /**
   * The manifest the app follows, e.g. a "pilot" target's "pilot". Default: the backend env the app is built for
   * (`main`, `develop`, `debug`, `local`).
   */
  channel?: string;
  /** How long a newly applied release has to call notifyReady() before it is rolled back, ms. Default 10000. */
  readyTimeout?: number;
  /**
   * Where an app posts what became of each release (downloaded, applied, confirmed, rolled back, failed), so rollback
   * rates are visible: a phone at its next launch or return to the foreground, a desktop app at launch and with each
   * check, with its CPU and the key that signed each release. Left out, nothing is sent.
   */
  report?: { url: string };
  /**
   * Desktop: the app looks for a release in the background (soon after it starts, then hourly), downloads it, and
   * installs it as it quits, so the next launch runs it. false leaves all three to the app's own `updates` calls. A
   * phone always takes a new web bundle by itself. Default true.
   */
  automatic?: boolean;
  /** Windows: SHA-1 thumbprints a release must be Authenticode-signed by, in place of the installed app's signer. */
  windowsSigners?: string[];
  /** Seconds a published manifest stays valid, at least 3600; left out, manifests never expire. */
  expiresIn?: number;
}

export interface AkanNativeIosConfig {
  /** Where the iOS app starts, over the section's `indexPath`. */
  indexPath?: string;
  /** The Apple team id: the universal links of `deepLinks.domains` (apple-app-site-association). */
  teamId?: string;
  infoPlist?: Record<string, AkanNativeValue>;
  entitlements?: Record<string, AkanNativeValue>;
  /** The app's part of the iOS privacy manifest (PrivacyInfo.xcprivacy), which an App Store upload requires. */
  privacy?: AkanNativeConfig["privacy"];
  /** Files copied into the app bundle, keyed by their path there; the value is the source, relative to the app folder. */
  files?: Record<string, string>;
  /** Leaves out the bar WebKit puts above the keyboard for a focused field, which a page cannot hide. Default false. */
  hideFormAccessoryBar?: boolean;
  /**
   * The picture of a push (`pictures`) and the sender's photo in place of the app icon (`senderPhoto`): both need the App ID
   * "<appId>.notifications" and its profile.
   */
  push?: NonNullable<AkanNativeConfig["push"]>["ios"];
}

export interface AkanNativeAndroidConfig {
  /** Where the Android app starts, over the section's `indexPath`. */
  indexPath?: string;
  /** The signing certificates' SHA-256 fingerprints: the app links of `deepLinks.domains` (assetlinks.json). */
  sha256CertFingerprints?: string[];
  /** The Firebase project's google-services.json, relative to the app folder, for FCM push. */
  googleServices?: string;
  /** The notification channel, status bar icon (relative to the app folder) and accent color of pushes. */
  push?: NonNullable<AkanNativeConfig["push"]>["android"];
  /** Media plays with sound without a tap first, as it does on iOS and the desktop: a signage screen. */
  autoplay?: boolean;
  /** The Android version whose rules the app follows: 36, what Google Play asks for (the default), or 37, Android 17. */
  targetSdk?: 36 | 37;
  /** XML at the `<manifest>` level; `${applicationId}` is replaced. */
  manifest?: string[];
  /** XML inside `<application>`. */
  application?: string[];
  /** XML inside the app's activity. */
  activity?: string[];
  /** Files copied into the app, keyed `res/<type>/<file>` or `assets/<path>`; the value is the source. */
  files?: Record<string, string>;
}

export interface AkanNativeDesktopServerConfig {
  /**
   * Packages the image installs and the desktop app's server goes without, along with what only they pull in: an
   * addon that needs the image's system (a ROS install), code only a process the desktop app never starts loads.
   * The server's own bundle must not import them. The image is unchanged.
   */
  omit?: string[];
  /**
   * The server bundles `env/env.server.<env>.<profile>.ts` in place of `env/env.server.<env>.ts`, so the environment's
   * own file and its secrets stay off the computers the app is installed on. The build refuses a profile file that holds
   * a secret-named value.
   */
  profile?: string;
  /** What the server mounts, as `AKAN_MODULES`: names, or `@edge` for every module whose `serve()` lists edge. */
  modules?: string[];
  /**
   * Variables the server starts with over the image's, written into the app where anyone on the computer reads them:
   * the build refuses a secret-named one, and those the launcher or the stage sets.
   */
  env?: Record<string, string>;
  /** Crashes in a row before the app gives up on its server, 5 unless named; `"forever"` for a screen nobody attends. */
  restart?: "forever" | number;
  /** Asks the running server's health route every `intervalMs` (10 s) and restarts it after `failures` (3) missed. */
  watchdog?: boolean | { intervalMs?: number; failures?: number };
  /**
   * The server applies the migrations of `script/migration` this computer has not run, before it serves and after a
   * copy of the database, which an update that is rolled back puts back. Without it none runs there. `true` takes every
   * migration; `{ from }` records those before that id as applied, for an app that was installed before it had this.
   */
  migrate?: boolean | { from: string };
}

export interface AkanNativeDesktopConfig {
  /** Where the desktop app starts, over the section's `indexPath`. */
  indexPath?: string;
  /**
   * The desktop app carries the app's server (API only, database mode single, on loopback) and its pages call
   * nothing else: `true`, or `{ omit, profile, modules }` to carry it without some of the image's packages, with a
   * secret-free env, or with only some modules. `build-desktop`,
   * `start-desktop` and `publish-update` all read it, and an installed app refuses a release that carries a server
   * when it has none, or none when it has one.
   */
  server?: boolean | AkanNativeDesktopServerConfig;
  /**
   * `false`: closing the last window hides it and the app goes on, with its `schedule`, its server and the pushes it
   * gets, until it quits. A click on the Dock, the tray (the `tray` plugin: give Windows and Linux its icon) or a
   * notification shows it again. By default the app quits with its last window.
   */
  quitOnLastWindowClosed?: boolean;
  /**
   * `"reload"`: a window whose page's process ends (a crash, a hang) loads it again every time, waiting
   * longer after each end in a row, and the app relaunches when the webview's browser process ends — for an
   * app nobody attends. `"errorPage"` (default): one reload, then an error page, and a quit for the browser.
   */
  recovery?: "errorPage" | "reload";
  /**
   * The main window from its first frame: borderless fullscreen, no taskbar button (Windows, Linux), and no title
   * bar or border (`frameless`, a kiosk drawn at an exact size).
   */
  window?: { fullscreen?: boolean; skipTaskbar?: boolean; frameless?: boolean };
  /**
   * Windows: `"auto"` answers getDisplayMedia() with the first screen at once, no picker or gesture — remote
   * support on an unattended screen; it covers every media request, so not for an app that asks for a camera.
   */
  screenCapture?: "picker" | "auto";
  /**
   * Windows installer: `"bootstrapper"` (default) carries Microsoft's small setup that downloads the WebView2 Runtime
   * where none is installed; `"standalone"` carries the whole runtime (~200 MB) for a PC offline at install.
   */
  webview2?: "bootstrapper" | "standalone";
  /** Windows: who publishes the app, as the installed app's Publisher and its executable's company name (default: the app name). */
  publisher?: string;
  /**
   * Windows, `build-desktop --package msix`: the app's names in Partner Center (Product identity). `identity` is
   * Package/Identity/Name; `publisher` is Package/Identity/Publisher, which outside the Store is the subject of the
   * certificate that signs, e.g. `CN=Acme Ltd, C=KR`. Windows knows an installed app by both, so a changed one is
   * another app.
   */
  msix?: { identity: string; publisher: string };
  /**
   * macOS: entitlements of the app's executable beyond what it gets by itself — the JIT's under the hardened runtime and
   * the camera's or microphone's when a usage text asks for it — e.g. `com.apple.security.cs.disable-library-validation`
   * for a native addon signed by another team. Read when the app is signed with a team (a Developer ID).
   */
  entitlements?: Record<string, AkanNativeValue>;
  /**
   * macOS: the app's `.provisionprofile`, relative to the app folder, which a build signed with a Developer ID carries.
   * It must allow each of `entitlements` outside `com.apple.security`. When it expires, installed copies stop opening.
   */
  provisioningProfile?: string;
  /**
   * macOS: Info.plist entries of the app, merged over the usage texts the permissions put there — e.g. the camera's and
   * microphone's texts in the app's own language. The bundle id, executable, name and versions cannot be set.
   */
  infoPlist?: Record<string, AkanNativeValue>;
  /**
   * macOS: the Finder window `build-desktop --installer` opens its dmg in — no toolbar or sidebar, the app's and the
   * Applications link's icons on a background, the app's icon on the mounted disk. Without it the window is 660×400 pt
   * on the framework's background, an arrow from the app at (180, 170) to Applications at (480, 170). A position is an
   * icon's center in points from the window's top left; the default background lines up with the default positions.
   */
  dmg?: AkanNativeDmgConfig;
  /**
   * The external-view plugin: `allowOrigins`, the exact origins (`scheme://host[:port]`, no path or wildcard) a view
   * may be opened for — a view's own `allowOrigins` narrow within them, and without any no view opens; `evaluate`, a
   * page may run script in a view (`evaluate`, `initScript`); `sendKey`, a page may type into one.
   */
  externalView?: { allowOrigins?: string[]; evaluate?: boolean; sendKey?: boolean };
  /**
   * The print plugin, for an app at a till or a label printer: `sendFile`, a page may print a PDF without a dialog
   * (`send({ file })`); `sendRaw`, a page may send a printer the bytes of its own language, which cut the paper and open
   * the cash drawer.
   */
  print?: { sendFile?: boolean; sendRaw?: boolean };
}

export interface AkanNativeDmgConfig {
  /** A PNG (or TIFF) the size of the window in points, relative to the app folder; `false` for a plain window. */
  background?: string | false;
  /** The same picture at twice the pixels, for a Retina display. */
  background2x?: string;
  /** The area under the title bar, in points. Default the background's size, at 200, 120 on the screen. */
  window?: { x?: number; y?: number; width?: number; height?: number };
  /** Default 128. */
  iconSize?: number;
  /** Default 13. */
  textSize?: number;
  app?: { x: number; y: number };
  applications?: { x: number; y: number };
}

/**
 * What a native app (iOS, Android, desktop) is: the app's `native` section and each of its targets have this shape. A
 * target takes the section and overrides it field by field: objects merge key by key, and any other value — a list
 * included — replaces the section's.
 */
export interface AkanNativeSettings {
  /** The client the app opens, a basePath the routes declare; an app without basePaths leaves it out. */
  basePath?: string;
  /**
   * The server a build for each environment calls, an origin such as `https://api.example.com`. Default: the first
   * domain the routes give the target's basePath for that environment, else `<app>-<env>.<serveDomain>`.
   * `AKAN_PUBLIC_SERVER_URL` at build time wins over both.
   */
  serverUrl?: { [env in Exclude<NativeEnv, "local">]?: string };
  /**
   * The other servers a build for each environment may switch to with `setServerOrigin`: https origins, exact or
   * `https://*.<domain>` for any one label under it. Push on a desktop connects to these too. Written into the page,
   * so an update can change them; the server the build calls is always allowed.
   */
  allowedServerOrigins?: { [env in Exclude<NativeEnv, "local">]?: string[] };
  /**
   * Where the app starts, and falls back to for a deep link's stack and a back with no history. Default `/`. A platform
   * section's own `indexPath` (`desktop.indexPath`) wins on that platform.
   */
  indexPath?: string;
  /** Default: the app's folder name. */
  appName?: string;
  /** Default: one made from the repository's and the app's names. */
  appId?: AkanNativeAppId;
  /** Executables, archives and the Swift module; letters, digits, `.`, `_` and `-`. Default: the app's folder name. */
  fileName?: string;
  /** Default `0.0.1`. */
  version?: string;
  /** Default 1. */
  buildNum?: number;
  /** A square PNG, relative to the app folder, or it with the color behind its transparent areas. */
  icon?: string | { image: string; backgroundColor?: string };
  /** A PNG shown centered at launch, or the launch screen's color, image and when it hides. */
  splash?: string | NonNullable<AkanNativeConfig["splash"]>;
  /** A window's and an external view's color before its page paints (and the splash's default): one, or `{ light, dark }`. Default white / black. */
  backgroundColor?: string | { light: string; dark: string };
  permissions?: NativePermission[];
  /**
   * What the app goes on with while it is not on the screen; each name puts only its own part into the app. `"audio"`:
   * the sound of an `<audio>` plays on, with the controls of the lock screen that `navigator.mediaSession` fills in.
   * On Android it also lets media play without a tap first, as the next track of a list does (`android.autoplay`).
   * `"transfers"`: downloads and uploads of files with `transfers` (`akanjs/client/native/transfers`), from and to the
   * servers the page itself may reach (`csp`). `"schedule"`: the `schedule` handlers of `background.ts`.
   * `"location"`: `track` (`akanjs/client/native/track`) records the way behind other apps; `permissions` names it too.
   * `"places"`: `places` (`akanjs/client/native/places`) wakes the app where it was told to. It needs `permissions:
   * ["location"]` and the app's own `ios.infoPlist.NSLocationAlwaysAndWhenInUseUsageDescription`. `"recording"`: the
   * microphone of `getUserMedia` stays open behind other apps; it needs `permissions: ["microphone"]`. `"bluetooth"`:
   * `keepDevice` (`akanjs/client/native/bluetooth-background`) stays connected to a device behind other apps and takes
   * its values; `permissions` names it too.
   */
  background?: NativeBackground[];
  /**
   * Native runtime plugins beyond the ones the permissions bring: a builtin id (`"iap"`), a folder, from the app's, or
   * the id of a lib's plugin that brings outside libraries, which no Android app gets unasked.
   */
  plugins?: string[];
  /** `access: true` for an app that reaches devices on the network it is on: brings the `local-network` plugin. */
  localNetwork?: AkanNativeConfig["localNetwork"];
  /**
   * The kinds of health data the app may ask to `read` and to `write` (iOS, Android 14 and newer), and the `page`, a
   * route of this app that opens without a sign-in, that says what it does with them: Android opens it from its
   * permission screens. Brings the `health` plugin (`akanjs/client/native/health`). A kind the installed app does not
   * name needs a store release.
   */
  health?: AkanNativeConfig["health"];
  /**
   * What the app gives its plugins and their libraries, such as the key a vendor issued: `${name}` in a plugin's
   * manifest entries and in an Android library's manifest. Anyone who has the app can read them.
   */
  values?: Record<string, string>;
  deepLinks?: AkanNativeDeepLinks;
  updates?: Partial<AkanNativeUpdatesConfig>;
  /**
   * The web inspector (Safari's, `chrome://inspect`) in a release build too, as a debug build always has it: for an
   * internal test target only, since anyone holding the device can then read and drive the page.
   */
  devtools?: boolean;
  /** Directives extend the default policy, a string replaces it (`"strict"` is the native preset), false ships none. */
  csp?: false | string | Record<string, string | string[]>;
  /**
   * The URL patterns a link and `opener` may open. Default https, `mailto:` and `tel:` links; `["*"]` is every web, mail
   * and phone link. Another app's scheme is named: `["https://*:*", "sms:*"]`.
   */
  openUrls?: string[];
  /**
   * What `filesystem` may touch in the documents folder (`base: "documents"`), which on a phone is the app's own and on
   * a computer the person's: globs below it, `["My App/**"]` for one folder and what is in it, `["**"]` for all of it.
   * Neither reaches a name that starts with a dot unless it writes the dot. Default none.
   */
  documentPaths?: string[];
  /**
   * Widgets and Live Activities; Android draws home screen widgets and ongoing notifications. `kinds` the widget
   * gallery offers, drawn from what the page stores with `widget` (`akanjs/client/native/widget`), and
   * `liveActivities.kinds` the page starts with `liveActivity` (`akanjs/client/native/live-activity`). An iOS device
   * build signs the extension ("<appId>.widgets") with its own profile; both App IDs need the App Group (`appGroup`).
   */
  widgets?: AkanNativeConfig["widgets"];
  /**
   * Puts the app into the system's share sheet for what `share` names (Android, iOS and macOS), and among the apps that
   * open the files `documents` names (every platform). An item is kept on the device until the page is done with it:
   * `useIncoming()` (`akanjs/webkit`) lists them, and `page`, a route of this app, opens when one arrives. A web app
   * installed from the browser declares `shareTarget()` and `fileHandlers` in its web manifest. With `share` an iOS
   * device build signs the extension ("<appId>.share") with its own profile; both App IDs need the App Group
   * (`appGroup`). A macOS build has the extension only when it is signed with an Apple certificate.
   */
  incoming?: { page: string } & NonNullable<AkanNativeConfig["incoming"]>;
  /**
   * What the app's icon offers by a long press or a right click, each a page of this app: Home Screen quick actions,
   * Android's shortcuts, the macOS Dock menu, the Windows jump list and a Linux launcher's actions. It opens as a deep
   * link does. `phrases` makes an entry an App Shortcut on iOS too, for Siri and Spotlight. The page adds entries of
   * its own with `shortcuts.set()` (`akanjs/client/native/shortcuts`); an app that lists none here and does add some
   * names `plugins: ["shortcuts"]`.
   */
  shortcuts?: AkanNativeConfig["shortcuts"];
  /**
   * The app's own notification sounds: `.wav` files relative to the app folder, each shorter than 30 seconds, named in
   * small letters, digits and `_`. A push or a local notification plays `sounds/ding.wav` with `sound: "ding"`. On
   * Android each has a notification channel of its own. A new sound needs a new store build. Windows plays its own.
   */
  sounds?: AkanNativeConfig["sounds"];
  /** The App Group an iOS app and its extensions share their files through. Default "group.<appId>". */
  appGroup?: string;
  ios?: AkanNativeIosConfig;
  android?: AkanNativeAndroidConfig;
  desktop?: AkanNativeDesktopConfig;
}

/** `native` in akan.config.ts. Without `targets` the app has one target, named `default`. */
export interface AkanNativeAppConfig extends AkanNativeSettings {
  targets?: Record<string, AkanNativeSettings>;
  /**
   * Whether locking the outside libraries asks osv.dev for their known vulnerabilities, which sends it their names and
   * versions. Default true.
   */
  audit?: boolean;
}

/** One target of the app, its fields over the app's `native` section and the defaults. */
export interface AkanNativeTarget extends Omit<
  AkanNativeSettings,
  "appName" | "appId" | "version" | "buildNum" | "updates"
> {
  name: string;
  appName: string;
  appId: AkanNativeAppId;
  version: string;
  buildNum: number;
  updates?: AkanNativeUpdatesConfig;
}

export interface AkanNativeAppResult {
  appName: string;
  appId: AkanNativeAppId;
  fileName?: string;
  version: string;
  buildNum: number;
  audit?: boolean;
  targets: Record<string, AkanNativeTarget>;
}
