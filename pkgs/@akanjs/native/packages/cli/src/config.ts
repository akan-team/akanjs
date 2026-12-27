// Public API for akan-native.config.ts (CLI-5).

import type { Platform } from "../../core/src/boot.ts";

export { CARRIED_SERVER } from "../../core/src/acl.ts";
export { serverPolicyOfSetting, WATCHDOG_DEFAULTS } from "../../desktop/src/serverPolicy.ts";
export { API_VERSION } from "./lib/api-version.ts";
export {
  APP_BACKGROUND,
  type AppBackground,
  type AppBackgroundName,
  type AppBackgroundSettings,
  appBackgroundSettings,
} from "./lib/app-background.ts";
export { type AppFeatures, appPlugins, BASE_PLUGINS } from "./lib/app-plugins.ts";
export { APP_CSP, appCsp, connectUrls, openSchemes } from "./lib/csp.ts";
export { folderFileName } from "./lib/filename.ts";
export { HEALTH_DUTIES } from "./lib/health.ts";
export {
  APP_PERMISSIONS,
  type AppPermissionName,
  type AppPermissionSettings,
  appPermissionSettings,
  type PermissionContribution,
  usagePlistKeys,
} from "./lib/permissions.ts";

/** A scope entry (PL-11): field → glob, e.g. { base: "documents", path: "exports/**" } or { url: "https://example.com/*" }. */
export type ScopeEntry = Record<string, string>;

/** A permission with scopes: the plugin enforces them for the calls this permission allows. */
export interface CapabilityPermission {
  identifier: string;
  allow?: ScopeEntry[];
  deny?: ScopeEntry[];
}

/**
 * Plugin permissions for some windows and platforms (PL-11, Tauri capability style). Identifiers:
 * "<plugin>:default", "<plugin>:all", "<plugin>:allow-<method>", "<plugin>:deny-<method>",
 * "<plugin>:allow-listen-<event>", "<plugin>:deny-listen-<event>", "<plugin>:<set>" (from the
 * plugin's manifest), and "core:deny-print". Anything not granted is refused with NOT_ALLOWED;
 * a deny wins over every grant, in every window.
 */
export interface Capability {
  /** Lowercase letters, digits and "-", unique. */
  identifier: string;
  description?: string;
  /** Desktop windows: "main" (the first window), window ids, or "*". Default every window. */
  windows?: ("main" | number | "*")[];
  /** Default every platform. */
  platforms?: Platform[];
  permissions: (string | CapabilityPermission)[];
}

/** A value of an Info.plist or entitlements entry. */
export type NativeValue = string | number | boolean | NativeValue[] | { [key: string]: NativeValue };

export interface AkanNativeConfig {
  app: {
    /** Reverse-DNS id, used as bundle id / application id. */
    id: string;
    /**
     * Display name: the .app folder, the Windows install folder and shortcuts, CFBundleDisplayName,
     * the Android label. Any language; no control characters, no / \ : * ? " < > |, no leading or
     * trailing spaces or trailing dot, not a Windows device name (CON, NUL, COM1 …).
     */
    name: string;
    /**
     * File name for executables, the Swift module and archives: letters, digits, ".", "_" and "-".
     * Default: the last part of `id` ("com.example.notes" → "notes"). Identifiers (data folders,
     * the Windows uninstall key and AUMID, the Linux desktop file) always come from `id`.
     */
    fileName?: string;
    /** Marketing version, e.g. "1.2.0". */
    version: string;
    /** Integer build number. Default 1. `akan-native build --build <n>` or AKAN_NATIVE_BUILD overrides it for one build. */
    build?: number;
    /**
     * The languages the app's pages have, its default first, e.g. ["en", "ko", "pt-BR"]. What iOS and macOS draw inside
     * the app (the buttons of an alert, a Mac's file dialog) is in the user's language only when it is one of these,
     * else in the first. Default ["en"].
     */
    locales?: string[];
  };
  web: {
    /** Folder with the built SPA: index.html (JS inlined) plus any static files such as public/ assets. */
    dir: string;
    /** Command that produces `dir`, run by `akan-native build` in the app folder. Optional. */
    build?: string;
    /** Path prefix for web deployments under a sub-path. Default "/". Apps always use "/". */
    base?: string;
    /**
     * The source HTML that `akan-native dev <platform> --hmr` hands to Bun's dev server (React Fast
     * Refresh), relative to the app folder: the file whose `<script type="module" src>` points at
     * the app's entry, like the one `web.build` bundles. Default "index.html".
     */
    devEntry?: string;
  };
  /** Plugin packages (or relative folders) that contain an native-plugin.json (PL-3). */
  plugins?: string[];
  /**
   * What the plugins may do, per window and platform (PL-11). Without it every plugin listed in
   * `plugins` gets its default permissions (usually everything it offers).
   */
  capabilities?: Capability[];
  env?: {
    /** Lowest-precedence values. Only PUBLIC_ keys are passed to the app. */
    defaults?: Record<string, string>;
    /**
     * Per-platform values (ENV-6), e.g. { android: { PUBLIC_API_URL: "http://127.0.0.1:8787" } } after
     * `adb reverse tcp:8787 tcp:8787` (at `android.targetSdk: 37` the emulator's 10.0.2.2 needs `localNetwork.access`).
     * They win over every shared value; .env.<platform> and .env.<mode>.<platform> win over them.
     */
    platforms?: Partial<Record<Platform, Record<string, string>>>;
  };
  shell?: {
    /** Painted before the page loads, to avoid a white flash (SH-3). */
    backgroundColor?: string;
    backgroundColorDark?: string;
    /** The web inspector in a release build too (a debug build always has it): internal test builds only. */
    devtools?: boolean;
  };
  /** Overrides for permission usage texts, e.g. { NSCameraUsageDescription: "..." }. */
  usageDescriptions?: Record<string, string>;
  /**
   * The app's part of the iOS privacy manifest (PrivacyInfo.xcprivacy, required for App Store
   * uploads). The Required Reason APIs of akan-native's shell and plugins are added by the build; list here
   * what the app's own data practices are.
   */
  privacy?: {
    /** NSPrivacyTracking. Default false. */
    tracking?: boolean;
    /** NSPrivacyTrackingDomains. */
    trackingDomains?: string[];
    /** NSPrivacyCollectedDataTypes, as Apple's dictionaries (NSPrivacyCollectedDataType, …Linked, …Tracking, …Purposes). */
    collectedDataTypes?: Record<string, string | boolean | string[]>[];
    /** Extra Required Reason APIs the app's own native code calls, e.g. { "DiskSpace": ["E174.1"] }. */
    accessedApis?: Record<string, string[]>;
  };
  /**
   * Permissions for web APIs used without a plugin (plugins.md C8): getUserMedia needs camera or
   * microphone, navigator.geolocation needs location, webkitSpeechRecognition needs speech and microphone. `true` or
   * the usage text iOS/macOS show, e.g. { microphone: "Record voice notes." }. Adds the Info.plist texts and Android
   * permissions.
   */
  permissions?: {
    camera?: string | true;
    microphone?: string | true;
    location?: string | true;
    speech?: string | true;
  };
  /**
   * Over-the-air updates (UP-2 web bundles on iOS / Android, UP-1 app updates on macOS), used by
   * @akanjs/native/plugins/updates. `akan-native update keygen` makes the signing key and prints its public key;
   * `akan-native update publish <platform>` writes signed releases for `url`. `publicKeys` lists the keys an app
   * trusts, the online signing key first and offline spares after (a key revokes only keys before it); `publicKey` is
   * the one-key form, and a desktop app built before protocol v2 trusts the first. `report.url` is where an app posts
   * what became of each release: a phone at its next launch or return to the foreground, a desktop app at launch and
   * with each check.
   */
  updates?: {
    url: string;
    publicKey?: string;
    publicKeys?: string[];
    /**
     * keyIds every release revokes (`update keygen` prints a key's), kept here so a release published from a fresh
     * folder still revokes them; `update publish --revoke` starts a revocation. A key may revoke only keys listed
     * before it in publicKeys, so a release is signed with one listed after them.
     */
    revokedKeys?: string[];
    channel?: string;
    readyTimeout?: number;
    report?: { url: string };
    /**
     * The release target a desktop binary is built for: its manifests name it and the app takes only its own, so a
     * release signed for one target cannot be served to another's apps. akan sets the native target's name.
     */
    target?: string;
    /**
     * Desktop: the app looks for a release in the background (soon after it starts, then hourly), downloads it, and
     * installs it as it quits. false leaves all three to the app's own `updates` calls. Default true.
     */
    automatic?: boolean;
    /**
     * Windows: SHA-1 thumbprints of the certificates a release must be Authenticode-signed by, in place of the
     * installed app's signer. List a renewed certificate before the release signed with it ships.
     */
    windowsSigners?: string[];
    /**
     * Seconds a manifest `update publish` signs stays good for: it carries a signed expiresAt, and apps refuse it
     * after then, so publish again before it passes. Absent: manifests do not expire.
     */
    expiresIn?: number;
  };
  /** Links that open the app, delivered through the app plugin's urlOpen (and getLaunchUrl). */
  deepLinks?: {
    /** Custom URL schemes (myapp://...). */
    schemes?: string[];
    /**
     * https links of these hosts (akanjs readiness O5-2): iOS universal links (associated-domains
     * "applinks:<host>") and Android app links (a verified intent filter per host). The site must
     * serve /.well-known/apple-app-site-association and /.well-known/assetlinks.json for the app;
     * Android debug builds carry android.debugAppIdSuffix in their id. pathPrefixes limit Android's
     * filter (iOS takes the paths from the site's file).
     */
    domains?: (string | { host: string; pathPrefixes?: string[] })[];
  };
  /**
   * Native settings beyond what plugins declare (akanjs readiness O5, architecture review F): merged
   * last, over the shell's and the plugins' (arrays union, dictionaries merged, the app's values win).
   */
  native?: {
    /**
     * What an app gives its plugins and their libraries: `${name}` in a plugin's infoPlist, entitlements, applicationXml
     * and manifestXml and in a library's manifest becomes the text here. Anyone can read them in the app.
     */
    values?: Record<string, string>;
    ios?: {
      /** Info.plist entries. Keys akan-native owns (bundle id, executable, versions, minimum OS) cannot be set. */
      infoPlist?: Record<string, NativeValue>;
      /** Entitlements (e.g. keychain-access-groups). associated-domains comes from deepLinks.domains. */
      entitlements?: Record<string, NativeValue>;
    };
    macos?: {
      /**
       * Entitlements of the main executable, over the hardened runtime's (allow-jit, allow-unsigned-executable-memory)
       * and those the usage texts ask for (the camera's, the microphone's). Read when the app is signed with a team.
       * One outside com.apple.security needs desktop.provisioningProfile, which must allow it.
       */
      entitlements?: Record<string, NativeValue>;
      /** Info.plist entries, such as usage texts in the app's language. Keys akan-native owns cannot be set. */
      infoPlist?: Record<string, NativeValue>;
    };
    android?: {
      /** XML at the <manifest> level (uses-permission, queries, …). ${applicationId} is replaced. */
      manifest?: string[];
      /** XML inside <application> (meta-data, services, receivers, providers). */
      application?: string[];
      /** XML inside the app's activity (intent filters). */
      activity?: string[];
    };
    /**
     * Files copied into the app. `to` is a logical place: "ios/<path>" (the app bundle), "android/res/<type>/<file>"
     * (a resource, e.g. android/res/raw/chime.mp3), or "android/assets/<path>". `from` is relative to the app folder.
     */
    resources?: { from: string; to: string }[];
  };
  security?: {
    /**
     * Content-Security-Policy for index.html (SEC-4). "strict" is akan-native's recommended policy
     * (`STRICT_CSP` in packages/cli/src/lib/csp.ts: same origin only, plus blob:/data: images and
     * media); a string or a directive map is used as given, e.g. `{ "default-src": "'self'", "connect-src":
     * ["'self'", "https://api.example.com"] }`. The build adds the hashes of index.html's inline scripts and
     * styles and puts the policy in a <meta> tag. Default: no policy.
     */
    csp?: "strict" | string | Record<string, string | string[]>;
    /** The shell's own policy (L0, docs/architecture.md "보안 계층"). */
    shell?: {
      /**
       * Schemes, besides http, https, mailto and tel, that links, window.open and the opener may
       * hand to the OS (e.g. "sms", another app's "otherapp"). javascript, file, data, blob, about,
       * content, intent and app can never be added.
       */
      externalSchemes?: string[];
    };
  };
  android?: {
    /**
     * The oldest WebView (Chromium major) the page runs on. On an older one the shell shows its own
     * "update Android System WebView" screen instead of a page that cannot run. Default 122, what
     * akanjs's page code (iterator helpers) needs, and the lowest it takes; raise it for newer syntax
     * or APIs the bundle uses. Android 10+ devices with Google Play update WebView themselves.
     */
    minWebViewVersion?: number;
    /**
     * The Android version whose rules the app follows (targetSdkVersion). Default 36, what Google Play asks for. 37 is
     * Android 17: a page then reaches a server on the local network, the emulator's 10.0.2.2 included, only once the
     * user allowed it (`localNetwork.access`). On an older Android nothing differs.
     */
    targetSdk?: 36 | 37;
    /**
     * Media plays with sound without a tap first, as it does on iOS and the desktop (WebView's
     * mediaPlaybackRequiresUserGesture off): an app nobody taps, such as a signage screen. Default false.
     */
    autoplay?: boolean;
    /**
     * Appended to app.id in debug builds (e.g. ".debug"), so a debug build installs next to the
     * release app. Deep links and app links must list the suffixed id for debug builds.
     */
    debugAppIdSuffix?: string;
    /** Appended to app.name in debug builds (e.g. " Dev"), so the launcher tells a debug build from the release app. */
    debugAppNameSuffix?: string;
    /**
     * The Firebase project's google-services.json (relative to the app folder), for the push plugin's
     * FCM module: its values become the string resources Firebase initializes from, as the
     * google-services Gradle plugin makes them (google_app_id, gcm_defaultSenderId, google_api_key, …).
     */
    googleServices?: string;
  };
  /**
   * The app's own sounds for notifications: .wav files relative to the app folder, each shorter than 30 seconds, named in
   * small letters, digits and "_". A push and a local notification name one without its ending ("ding" for
   * "sounds/ding.wav"). Android gets a channel for each, which people can silence by itself. Windows plays its own.
   */
  sounds?: string[];
  /** Remote notifications (the push plugin). */
  push?: {
    android?: {
      /**
       * The channel pushes arrive in: Firebase's default channel for messages that name none (while
       * the app is not in front) and the plugin's own notifications in front. Default: Firebase's
       * "Miscellaneous" channel in the background and "Notifications" in front.
       */
      channel?: { id: string; name: string; importance?: "min" | "low" | "default" | "high"; description?: string };
      /**
       * The status bar icon: a white-on-transparent PNG (Android shows only its alpha), ideally
       * 96×96. Default: the app icon, which shows as a gray square.
       */
      smallIcon?: string;
      /** The notification's accent color, e.g. "#1a73e8". */
      color?: string;
      /**
       * Draws the photo of the person a push is from in place of the app icon, which moves to its corner, the way a
       * messenger's do: for a notification message whose data carries `senderName` and an https `senderAvatarUrl`
       * (`senderId`, and `conversationTitle` for the room of a group talk, `rawBody` for the words without the
       * sender's name). Each sender or room becomes a shortcut of the app, which Android asks for, until
       * push.unregister(). Any other push, or a photo that is not there within 5 seconds, shows as it does without
       * this. Default false.
       */
      senderPhoto?: boolean;
    };
    ios?: {
      /**
       * Draws the photo of the person a push is from in place of the app icon, which moves to its corner, the way a
       * messenger's do. The build adds a notification service extension ("<bundle id>.notifications", with a
       * provisioning profile of its own) and the app's Communication Notifications capability, so the App ID needs
       * both. A push is drawn this way when it carries "mutable-content": 1 and, beside aps, `sender`
       * { id, name, avatarUrl } with an https avatarUrl; `conversationTitle` names the room of a group talk. iOS
       * remembers each sender until push.unregister(). Any other push, or a photo that is not there within 8 seconds,
       * shows as it does without this. Default false.
       */
      senderPhoto?: boolean;
      /**
       * Whether the build carries the notification service extension ("<bundle id>.notifications") that puts the picture
       * of a push on it: `imageUrl` beside aps, an https address, with "mutable-content": 1. The extension needs an App ID
       * and a provisioning profile of its own. Left out, a device build without that profile warns and goes on without
       * the extension; `true` makes it stop, and `false` leaves the extension out. From 5.0 on, left out is `true`.
       */
      pictures?: boolean;
    };
  };
  /**
   * What the soft keyboard does to the page from the first frame (akanjs readiness O6-1): "resize"
   * (default) shrinks the page by the keyboard, "none" lets it cover the page. keyboard.setResizeMode()
   * changes it at run time.
   */
  keyboard?: { resize?: "resize" | "none" };
  ios?: {
    /** Hide the bar with previous / next / Done above the keyboard for form fields. Default false. */
    hideFormAccessoryBar?: boolean;
    /**
     * Appended to app.id in debug builds (e.g. ".debug"), so a debug build installs next to the
     * App Store app instead of replacing it. A device build then signs with a profile for the suffixed id.
     */
    debugAppIdSuffix?: string;
    /** Appended to app.name in debug builds (e.g. " Dev"), so the home screen tells a debug build from the App Store app. */
    debugAppNameSuffix?: string;
  };
  desktop?: {
    /**
     * Closing the window quits the app (after app.onBeforeQuit handlers). With false, closing only
     * hides the window: the app keeps running, a Dock click shows it again, Cmd+Q quits. Default true.
     */
    quitOnLastWindowClosed?: boolean;
    /**
     * What a window does when its page's web process ends: a crash, a hang, out of memory. "errorPage"
     * (default) loads the page again once and shows an error page when it ends again within a minute, so a
     * page that crashes on load does not loop; the app quits when the webview's browser process ends
     * (Windows). "reload" loads it again every time, waiting longer after each end in a row (1 s, doubling
     * to a minute), and relaunches the app when the browser process ends: an app nobody attends, such as a
     * kiosk or a signage screen. iOS and Android always start the page over.
     */
    recovery?: "errorPage" | "reload";
    /**
     * The main window from its first frame: `fullscreen` (borderless, on the display the window opens on)
     * `skipTaskbar` (no taskbar button; Windows and Linux) and `frameless` (no title bar or border). A plugin's
     * launch phase may still decide otherwise (DesktopContext.launch.setWindow). Default false for all three.
     */
    window?: { fullscreen?: boolean; skipTaskbar?: boolean; frameless?: boolean };
    /**
     * Windows: "auto" answers the page's getDisplayMedia() with the first screen at once, without the picker or a
     * user gesture: a remote-support session on an unattended screen. It is Chromium's switch for automated media
     * tests (--use-fake-ui-for-media-stream), made for every media request, so keep it to an app whose pages ask
     * for no camera or microphone. Default "picker". WebView2's choice by title follows the UI language, so none is
     * offered. macOS and Linux ignore it.
     */
    screenCapture?: "picker" | "auto";
    /**
     * Windows installer: "bootstrapper" (default) carries Microsoft's 2 MB setup that downloads the WebView2
     * Runtime when the PC has none; "standalone" carries the whole runtime (~200 MB), for a PC that is offline or
     * behind a proxy at install. Either runs only where no runtime is installed.
     */
    webview2?: "bootstrapper" | "standalone";
    /**
     * Who gives the app out. Windows: the installed app's Publisher (Apps & features), and its executable's company name
     * (default: the app name). Linux: the Maintainer of a `--package deb` (default: the app name).
     */
    publisher?: string;
    /**
     * Windows, `--package msix`: the app's names in Partner Center (Product identity). `identity` is
     * Package/Identity/Name; `publisher` is Package/Identity/Publisher, which outside the Store is the subject of the
     * certificate that signs, e.g. "CN=Acme Ltd, C=KR". Windows knows an installed app by both, so a changed one is
     * another app.
     */
    msix?: { identity: string; publisher: string };
    /**
     * A server the app starts beside its window (akanjs `native.desktop.server`). `dir` is copied to
     * the app's resources (`server/`), and `entry` there runs on the app's own Bun with `env`, bound to
     * a loopback port picked at launch; the page reads its URL as PUBLIC_AKAN_SERVER_URL. The launcher
     * sets PORT, JWT_SECRET, the data folders (`<app local data>/server`) and the listen host itself.
     * `restart`: crashes in a row before it gives up (5), or "forever"; `watchdog`: its health route asked every
     * `intervalMs`, `failures` missed in a row restarting it.
     */
    server?: {
      dir: string;
      entry: string;
      env?: Record<string, string>;
      restart?: number | "forever";
      watchdog?: { intervalMs: number; failures: number };
    };
    /**
     * The servers the app is made for, as origins: the one its page calls and those it may switch to (akanjs
     * `native.allowedServerOrigins`), `https://*.example.com` for any one label. Push connects to these, to the server
     * the app carries and, in a dev build, to one of this computer.
     */
    serverOrigins?: string[];
    /**
     * A folder of executables the app carries (akanjs `bin`): copied to the app's resources (`bin/`) and put
     * first on the app's PATH at launch, so its plugins and its server find them by name before the computer's.
     * macOS builds sign every Mach-O file in it.
     */
    bin?: string;
    /**
     * macOS: the app's provisioning profile (.provisionprofile), relative to the app folder. A build signed with a
     * Developer ID or an Apple Development certificate carries it, and says who the app is with the app id and team it
     * allows; an entitlement of the app outside com.apple.security needs one. Any other build leaves it out.
     */
    provisioningProfile?: string;
    /**
     * macOS: the Finder window the disk image (`--installer`, API `macos.dmg`) opens in: no toolbar, sidebar or status
     * bar, the app's and the Applications link's icons on a background, and the app's icon on the mounted disk. Without
     * it the window is 660×400 pt on akan-native's background, an arrow from the app at (180, 170) to Applications at
     * (480, 170). A position is an icon's center, in points from the window's top left; the default background lines
     * up with the default positions only.
     */
    dmg?: DmgConfig;
  };
  /**
   * App icon for every platform, generated from one square PNG, ideally 1024×1024 (CLI-8).
   * Full-bleed icons work best: iOS and Android mask the corners, macOS gets its rounded grid.
   * `backgroundColor` fills transparent areas where a platform needs an opaque icon (iOS, the
   * Android adaptive icon background). Default: the top-left pixel of an opaque icon, else white.
   * Without an icon the platforms show their placeholder icon.
   */
  icon?: string | { image: string; backgroundColor?: string };
  /**
   * Home screen and lock screen widgets and Live Activities, drawn from what the widget and live-activity plugins
   * store per kind; Android draws home screen widgets and ongoing notifications (Live Updates on Android 16). An iOS
   * device build needs the App Group on the App IDs of the app and of "<bundle id>.widgets", and a profile for each.
   */
  widgets?: WidgetsConfig;
  /** For an app that reaches devices on the network it is on. Google Play asks for a reason from 25 August 2027. */
  localNetwork?: LocalNetworkConfig;
  /** The kinds of health data the app reads and writes, and its page that says why. Counts on iOS and Android. */
  health?: HealthConfig;
  /**
   * What other apps may send to this one: the incoming plugin keeps it on the device until the page is done with it.
   * `share` counts on Android, iOS and macOS: an iOS device build needs the App Group on the App IDs of the app and of
   * "<bundle id>.share", and a profile for each; a macOS build a team's signature. `documents` count on every platform.
   */
  incoming?: IncomingConfig;
  /**
   * What the app's icon offers by a long press (iOS, Android) or a right click (Windows, Linux, and macOS while the app
   * runs). Each opens a page of the app, as a deep link does; a phone shows the first four. The page adds its own with
   * the shortcuts plugin.
   */
  shortcuts?: ShortcutConfig[];
  /**
   * The App Group an iOS app shares files through with its extensions, for widgets and `incoming.share`. Default
   * "group.<bundle id>": a debug build, whose bundle id has its suffix, keeps its own data.
   */
  appGroup?: string;
  /** Launch screen on iOS and Android (SH-6). Desktop windows stay hidden until the first page load instead. */
  splash?: {
    /** Default: shell.backgroundColor / shell.backgroundColorDark. */
    backgroundColor?: string | { light: string; dark: string };
    /**
     * PNG shown centered, fitted into 136×136 pt (iOS) / dp (Android). Without it Android shows
     * the app icon (the platform default) and iOS only the color.
     */
    image?: string;
    /** Hide when the first page load finishes. With false, call splash.hide() (@akanjs/native/plugins/splash-screen). Default true. */
    autoHide?: boolean;
    /** Hide after this many milliseconds at the latest, with a warning. Default 10000. */
    timeout?: number;
  };
}

export interface WidgetKindConfig {
  /** The `kind` the widget plugin's calls name. */
  id: string;
  /** Shown in the widget gallery, `description` under it. */
  name: string;
  description?: string;
  families?: ("small" | "medium" | "large" | "circular" | "rectangular" | "inline")[];
}

export interface LiveActivitiesConfig {
  /** The `kind` values the live-activity plugin's calls and a push-to-start name. */
  kinds: string[];
  /** Lets the server push updates more often than iOS's hourly budget, once the user allows it. */
  frequentUpdates?: boolean;
}

/**
 * A Control Center control (iOS 18): a button the widget plugin hears as an `action` "press", a toggle ("toggle",
 * its state shared with setControl), or with `url` a button that opens the app there.
 */
export interface WidgetControlConfig {
  id: string;
  name: string;
  /** An SF Symbol name. */
  symbol: string;
  toggle?: boolean;
  url?: string;
}

export interface WidgetsConfig {
  kinds?: WidgetKindConfig[];
  liveActivities?: LiveActivitiesConfig;
  controls?: WidgetControlConfig[];
  /** The same as `appGroup` beside `widgets`. */
  appGroup?: string;
  /** PNGs a template draws with `w.image(name)`, each path from the app's folder; the extension carries them. */
  images?: Record<string, string>;
}

/** Weight and workouts: what the health plugin writes. */
export type HealthWriteType = "weight" | "workouts";
export type HealthReadType = "steps" | "heartRate" | "sleep" | HealthWriteType;

export interface HealthConfig {
  /**
   * What the health plugin may ask to read. iOS shows `usageDescriptions.NSHealthShareUsageDescription` with its question,
   * a sentence that names the kinds unless the app gives its own, of 12 letters or more. "workouts" brings their
   * distance along.
   */
  read?: HealthReadType[];
  /** What it may ask to write; the text of iOS is `usageDescriptions.NSHealthUpdateUsageDescription`. */
  write?: HealthWriteType[];
  /**
   * The app's page that says what it does with health data, such as "/privacy", which opens without a sign-in. Android
   * opens it from its permission screens, and allows no health data to an app without one.
   */
  page: string;
}

export interface LocalNetworkConfig {
  /**
   * The app connects to devices on the network it is on: the usage text iOS and macOS show with their question
   * (`usageDescriptions.NSLocalNetworkUsageDescription` replaces it) and, at `android.targetSdk: 37`, the permission
   * Android 17 wants. The page asks with the local-network plugin, which an akan.config.ts brings with this.
   */
  access?: boolean;
  /**
   * What the app may look for with `discoverServices` and `pickService`: the types devices announce with Bonjour, such
   * as "_ipp._tcp" for printers. iOS and macOS want them in the app, so a new one is a store release. On Android 17
   * `discoverServices` needs `access` too; the system's picker does not.
   */
  services?: string[];
}

export interface IncomingConfig {
  /** Puts the app into the share sheet for what is named here. */
  share?: IncomingShareConfig;
  /** Files a person opens with the app: by a double click, from "open with", or from another app. */
  documents?: IncomingDocumentConfig[];
}

export interface IncomingDocumentConfig {
  /** What the system calls such a file, e.g. "Board". */
  name: string;
  /** A MIME type in lower case; a viewer may name a family (`image/*`). */
  mime: string;
  /** Lower case, without the dot. Needed for a type of the app's own and for one with no usual ending. */
  extensions?: string[];
  /** `owner`: the app makes these files, so the systems learn the type from it. Default `viewer`. */
  role?: "owner" | "viewer";
  /**
   * Apple's identifier of the type. Give it for a type another app defines (`com.google.earth.kml`): beside that app an
   * iPhone and a Mac know its files by no other name. Default "<app id>.<first ending>" where Apple has none.
   */
  uti?: string;
}

export interface IncomingShareConfig {
  text?: boolean;
  /** Links, told apart from the words around them. A caption beside one comes along. */
  links?: boolean;
  /** MIME types in lower case, `image/*` for every image. */
  files?: string[];
  /** The most files one share brings, 10 unless set and at most 100. */
  maxFiles?: number;
}

/** One text, or one for each of the app's languages, the first of them always there. */
export type LocalText = string | Record<string, string>;

export interface ShortcutConfig {
  /** Your own name for it: letters, digits and dashes. Automations of a person on iOS go by it, so keep it. */
  id: string;
  title: LocalText;
  icon?: {
    /** A square PNG from the app's folder, for Android. iOS draws its shape in one color when there is no `symbol`. */
    image?: string;
    /** An SF Symbol, for iOS. */
    symbol?: string;
  };
  /** A page of the app: `/note/new`. */
  url: string;
  /**
   * Makes it an App Shortcut on iOS: Siri and Spotlight take these phrases, each naming the app once as `{app}`. A list
   * for each of the app's languages, the first of them always there.
   */
  phrases?: Record<string, string[]>;
}

export interface DmgConfig {
  /** A PNG (or TIFF) the size of the window in points, or false for a plain window. */
  background?: string | false;
  /** The same picture at twice the pixels, for a Retina display: the disk image carries both in one TIFF. */
  background2x?: string;
  /** In points. Default the background's size (660×400 without one) at 200, 120 on the screen. */
  window?: { x?: number; y?: number; width?: number; height?: number };
  /** Default 128. */
  iconSize?: number;
  /** Default 13. */
  textSize?: number;
  app?: { x: number; y: number };
  applications?: { x: number; y: number };
}

export function defineConfig(config: AkanNativeConfig): AkanNativeConfig {
  return config;
}
