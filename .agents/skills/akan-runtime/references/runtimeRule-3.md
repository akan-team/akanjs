<!-- akan:generated -->

## Worker Processes — `workers` In `akan.config.ts`

Code the server must not load into its own process — a native addon that can crash or block it, a model runtime, a
long CPU job — is a worker: an entry file an `akan.config.ts` names, built apart from the server and run as a
process of its own.

```ts
const config: AppConfig = { workers: { vision: "srvkit/vision.worker.ts" } }; // apps/<app>/akan.config.ts
```

```ts
import { AppWorker } from "akanjs/server"; // an adapter under srvkit/

const worker = AppWorker.spawn<VisionReply>("vision", {
  env: { MODEL_DIR: modelDir },
  onMessage: (reply) => this.#settle(reply),
});
worker.send({ id, frame });
await worker.stop();
```

- **The declaration is the whole contract.** A name is letters, digits, `-` and `_`; an entry is a `.ts`, `.mts`,
  `.js` or `.mjs` path relative to the `akan.config.ts` that declares it. A bad name, an absolute path or another
  extension stops the config load, and an entry file missing at build stops the build, each naming the key.
- **A lib declares the workers its own code spawns**, in `libs/<lib>/akan.config.ts`, and every app that depends on
  the lib builds and runs them with nothing repeated in the app. An app's own entry of the same name wins; two libs
  an app depends on that name different files for one worker stop the start, test or build until the app's config
  picks one. `akan test <lib>` runs the lib's workers and those of the libs it depends on.
- **`akan build` writes `workers/<name>.js`**, each worker an entry of its own bundled like the server (the same
  externals, the same server env plugin), never a chunk of `server.js`. The image and a desktop app's server carry
  the folder. In a source run (`akan start`, `akan test`) there is no built file, so the worker runs from its
  declared source; a worker added to the config needs the dev server restarted.
- **Keep the entry out of the layer barrel.** A dotted file name (`vision.worker.ts`) or an underscore folder
  (`srvkit/_vision/`) is left out of the generated `index.ts`, so the server never loads what the worker imports.
  The entry imports what it needs by path, never the `srvkit` barrel or `server.ts`.
- **`AppWorker.spawn(name, options)`** starts it with the Bun that runs the server and returns at once.
  `AppWorker.pathOf(name)` is the file it runs, for code that spawns by hand; an undeclared name throws
  `AppWorkerError` (`workerNotDeclared`).
- **The server's env does not reach the worker.** It gets what a process needs to start (`PATH`, `HOME`, the temp
  folder, `TZ`) plus `options.env`, and Bun loads no `.env` file for it, so a secret of the server is handed over by
  name or not at all. `inheritEnv: true` hands over everything.
- **Output is relayed to the server's logger**, line by line: stdout as `info`, stderr as `warn`, under
  `Worker:<name>` or `options.logger`.
- **`onMessage` opens an IPC channel**: the worker's `process.send(message)` arrives there, and `worker.send(message)`
  reaches its `process.on("message")`. Without `onMessage`, `send` throws `workerNotConnected`, as it does while the
  worker is down.
- **A worker that exits with an error or on a signal is started again**, after 1s, doubling up to 30s, and back to 1s
  after a message or a run longer than the cap; `restart: { minMs, maxMs }` sets the delays and `restart: false`
  leaves it down. An exit with code 0 is the worker finishing: it stays down. `onExit(exitCode)` hears each exit
  `stop` did not cause, `null` for a signal.
- **`stop()`** sends SIGTERM, then SIGKILL after 2s, and resolves once the process is gone. When the server process
  exits, every running worker gets SIGTERM; a server killed with SIGKILL leaves its workers running, so a worker that
  must not outlive it is given `onMessage` and exits on its own `process.on("disconnect")`.

## Native Apps — The `native` Section

An app's iOS, Android and desktop (macOS, Windows, Linux) apps are the `native` section of its `akan.config.ts`.
Each ships the CSR bundle on the native runtime, so one set of pages serves the web and every app.

```ts
const config: AppConfig = {
  native: {
    appName: "Board",
    appId: "com.example.board", // or one per platform: { default, ios, android, macos, windows, linux }
    version: "1.2.0",
    buildNum: 12,
    indexPath: "/explore", // the first page, and where a deep link's stack and a back with no history land
    permissions: ["camera", "push"],
    plugins: ["file-picker", "keep-awake"],
    deepLinks: { schemes: ["board"], domains: ["board.example.com"] },
    ios: { teamId: "ABCDE12345" }, // universal links for deepLinks.domains
    android: { googleServices: "secrets/google-services.json", sha256CertFingerprints: ["…"] }, // FCM, app links
    desktop: { server: true },
  },
};
```

- **Without `targets` the app has one target, `default`** — the usual case, with every setting in the section
  itself; `native: { desktop: { server: true } }` alone is a whole desktop app that carries its server. Defaults:
  the app's folder name for `appName` and `fileName`, an id made from the repository's and the app's names for
  `appId`, `0.0.1` and `1`.
- **To let the user choose a person, add the `contact-picker` plugin, not the `contacts` permission**; `calendar`
  adds an event the same way. Google Play refuses `READ_CONTACTS` where the picker would do.
- **An app that calls a local network device sets `localNetwork: { access: true }`** and first asks with
  `localNetwork.requestPermission()`.
- **A target is another app made from the section.** It has the section's shape minus `targets` and overrides it
  field by field: plain objects merge key by key — `ios`, `android`, `desktop`, `deepLinks`, `updates` and the
  objects inside them — and every other value replaces the section's, a list included, so a target's `plugins` or
  `permissions` is its whole list. An `icon` or `splash` object is one value. Once `targets` is declared, only the
  targets it names are built:

  ```ts
  native: {
    appId: "com.example.board",
    plugins: ["file-picker"],
    targets: {
      board: {},
      lobby: { appId: "com.example.lobby", plugins: ["file-picker", "keep-awake"], desktop: { recovery: "reload" } },
    },
  },
  ```

- **A platform section may name its own `indexPath`**, which wins on that platform: `indexPath: "/mobile"` with
  `desktop: { indexPath: "/" }` opens the phones on `/mobile` and the desktop app on `/`, from one target, so no
  command needs `--target`. It moves the dev build's first page and the `indexPath` its bundle carries alike.
- **A phone app opened within six hours of being left keeps its back stack**, for the same account and language; past
  that it opens on `indexPath`. A launch deep link lays its own stack.
- **`basePath` is the client a target opens.** An app with no basePaths leaves it out. Without `targets`, the one
  target opens the basePath named like the app when there is one; in an app with basePaths, a target that names
  none is a template, and `--target <basePath>` builds that client from it.
- **A build calls its target's `serverUrl.<env>`** (an origin), else the first `routes` domain of its basePath, else
  `<app>-<env>.<serveDomain>` with a warning; `AKAN_PUBLIC_SERVER_URL` wins. `bundle.json` records the address.
- Every native command takes `--target <name>`. `build-*`, `release-*`, `update-keygen` and `publish-update` also
  take `all`; `start-*` and `pack-update` handle one target at a time.
- **Everything a build makes is under `dist/native/<app>/<target>/`**: `build/<platform>` (`build-ios`,
  `build-android`, `build-desktop`), `dev/<platform>` (the dev builds `start-*` run), `updates` (what
  `publish-update` signs and `pack-update` packs), `web` (the bundle the app loads) and `bin`. It sits outside
  `dist/apps/<app>`, which every `akan build` empties, so a signed release waiting for upload survives the next
  build; `akan start` leaves it alone too. A release build adds `symbols/`, which its crash reports are read with.
- **`start-ios` / `start-android` / `start-desktop` run a dev build that loads its pages from `akan start`.** It has
  to be running — except for a desktop app that carries its server, which starts it when none of this checkout
  answers. `--release true` runs a release build of the app's own bundle instead. On macOS it opens the app as the
  Finder does, so camera, microphone and notification prompts name the app, not the terminal.
  macOS asks for notifications once per bundle id, dev or release: a prompt still open when the app quits is a
  refusal, undone only in System Settings › Notifications. An app in `/tmp` or `$TMPDIR` cannot ask.
- **A desktop app builds only for the computer that builds it** — a `.app` on macOS, and an unsigned folder on
  Windows and Linux. `build-desktop --installer true` adds what a person downloads: a per-user NSIS setup on Windows
  (`/S` installs silently), a dmg on macOS, and on Linux an AppImage (it needs `mksquashfs`, and cannot update
  itself) beside a `.tar.gz` whose `install.sh` installs the app folder for the user in `~/.local/opt/<app id>`, the
  install `updates` replaces. The dmg opens on a drag-to-Applications window with the app's
  icon on the mounted disk, laid out without Finder so CI builds it too; `native.desktop.dmg` (per target as well)
  replaces the background (`background`, `background2x` for Retina) and moves the window and the icons (`window`,
  `iconSize`, `textSize`, `app`, `applications`, in points) — the default background lines up with the default icon
  positions only. `--arch arm64|x64` builds a Windows or Linux app for the
  other CPU of that OS: the Rust library, Bun's executable, the server's `bun install --cpu` and each `bin` file
  follow it, and a server addon with no binary for that CPU stops the build. A macOS app is Apple silicon only —
  Intel Macs are not a target, so `--arch x64` on macOS is refused.
- **A release is signed only with `--sign` and notarized only with `--notarize`** (`build-desktop`,
  `publish-update`); the environment names the identity and never decides to use it, so a shell exporting a Developer
  ID signs and uploads nothing unasked. Every release build and every `publish-update` of a target that carries a
  server, signed or not, first searches that server for every secret value of the workspace's server env files and
  refuses with the paths; an env file it cannot evaluate stops the release too, and a debug build is not searched.
  One line then names the identity and the service the app goes to.
- **`release-ios` signs with what Xcode keeps**; `AKAN_NATIVE_IOS_IDENTITY` and `_PROFILE` choose among several.
- **A macOS release for download is signed with a Developer ID and notarized.**
  `AKAN_NATIVE_MACOS_IDENTITY` names a keychain identity, or `AKAN_NATIVE_MACOS_CERTIFICATE` +
  `_CERTIFICATE_PASSWORD` a `.p12` the build imports into a keychain of its own (a CI runner);
  `AKAN_NATIVE_MACOS_NOTARY_KEY` + `_KEY_ID` + `_ISSUER` (an App Store Connect API key) or `_NOTARY_PROFILE` are the
  credentials `--notarize` staples the app and the dmg with. Every Mach-O file — the server's addons and `bin` included — is
  signed inside out with the hardened runtime and a timestamp; the executable gets Bun's JIT entitlements and the
  camera's or microphone's when a usage text asks for them, and `desktop.entitlements` adds the app's own.
  `publish-update --sign` signs with the same identity, since the updater checks the installed app's signature. Without a
  Developer ID the build warns, because Gatekeeper blocks a downloaded copy.
- **A Windows release is signed with Authenticode.** `AKAN_NATIVE_WINDOWS_CERTIFICATE` +
  `_CERTIFICATE_PASSWORD` (a `.pfx`), `AKAN_NATIVE_WINDOWS_THUMBPRINT` (a certificate in the store, a token's or an
  HSM's), or `AKAN_NATIVE_WINDOWS_SIGN_COMMAND` (a JSON array run per file with `{file}`, e.g. signtool with Azure
  Trusted Signing's dlib) signs every PE file of the app — the server's `.node` and `bin` included — the setup program
  and the uninstaller it writes, SHA-256 with a timestamp (`AKAN_NATIVE_WINDOWS_TIMESTAMP_URL`).
- **`updates: { url, publicKeys }` lets an installed app update itself** — the whole app on a desktop, the web
  bundle on a phone. `akan update-keygen <app>` makes the signing key once
  (`~/.akan/native/keys/<app id>.update.key`, or the path `AKAN_NATIVE_UPDATE_KEY` names) and prints its public
  key. List the online signing key first and offline spares after it (up to three): a binary trusts all of
  them, phone or desktop, and a key may revoke only the keys listed before it, so a leaked key cannot lock out its
  spares. Only a desktop app built before protocol v2 (akanjs 3.1.1) trusts the first alone; `publicKey` is the one-key
  form. `akan publish-update <app>` builds and signs a release
  into `updates/`: upload that release's files to `url` and its manifest last, or let
  `--upload s3://<bucket>/<prefix>` do it (credentials and endpoint from `S3_*` or `AWS_*`; a release file the bucket
  holds is skipped), which sends that release alone, and nothing when it is missing or fails a check. Never upload the
  folder whole: a phone's is also where `pack-update` writes by default.
  A phone reads only `<url>/<platform>/<channel>/<nativeApi>.json`, so each store generation on a channel takes its
  own fixes.
  `akan pack-update` writes an unsigned pack for whoever holds the key and records it in `<out>/pack.json`: a phone's
  web bundle (exit 2 when `--against` says it needs a new store build), or with `--platform desktop` this OS's app
  archive, with the delta from `--previous <archive>`; the holder signs its template with `fillManifest`,
  `manifestBytes` and `updateEnvelope` of `akanjs/native/api`. `publish-update --republish <bundle>` signs an earlier
  desktop release again as the newest: a rollback with no build, of another OS too (`--platform windows --arch x64`). `akan push-update` packs and uploads to the Akan
  Cloud project that holds the key, and `akan register-binary` registers a store build after `release-*`. A release
  that hangs is rolled back while the app runs, and `report: { url }` has an app, phone or desktop, post what became
  of each release (applied, confirmed, rolled back and why) at its next launch, so rollback rates are visible. `devtools: true`
  opens the web inspector of a release build for an internal test target. The channel is the backend env the binary was built for unless `channel` names one;
  on a desktop, `updates.setChannel({ channel })` moves the installed app to another manifest until set back with
  `null` — a server putting a device on a pilot channel — and never to a release older than the one running. A
  release that does not come up is rolled back to the one before.
- **Push on a desktop comes from the app's own server**: `permissions: ["push"]` brings it, the app holds one
  connection while it runs, and nothing arrives while it is closed. `desktop.quitOnLastWindowClosed: false` (default
  `true`) keeps it running with its windows closed.
- **An unattended screen** — signage, a kiosk — takes `desktop.recovery: "reload"` (a crashed page loads again,
  and the app relaunches when the webview ends), `desktop.window: { fullscreen, skipTaskbar, frameless }`,
  `desktop.screenCapture: "auto"` (Windows answers `getDisplayMedia()` with the first screen, no picker) and
  `android.autoplay` (media plays with sound without a tap). Its carried server takes `desktop.server: { restart:
  "forever", watchdog: true }` — restarted after every crash, never given up on, and killed and restarted when its
  health route stops answering (every 10 s, 3 misses; `{ intervalMs, failures }` to tune) — and
  `desktop.webview2: "standalone"` puts the whole WebView2 Runtime (~200 MB) in the Windows setup for a PC offline at
  install. `desktop.server.env` adds variables to the server's start; the build refuses a secret-named one and those
  the stage owns. The `window` plugin places it: `placeOnDisplay({ index, bounds, unit: "physical" })` puts a window
  on one display in that display's device pixels — a 640×128 LED panel — lowering the minimum size to fit, beside
  `setAlwaysOnTop`, `setCursorVisible` (which hides the pointer over its external views too, on Windows) and
  `setDecorations`. `native.backgroundColor` (or `{ light, dark }`) is what a window and an external view show before
  their page paints, so a dark board never flashes white, and `desktop.publisher` names who publishes a Windows app in
  Apps & features and its executable's company (the app name when unset, never Bun's own).
- **A companion window** — a figure floating over the desktop — is `createWindow({ path, width, height, minWidth,
  minHeight, frameless, transparent, alwaysOnTop, skipTaskbar, focusable: false, visibleOnAllWorkspaces,
  auxiliary: true })`; `setIgnoreCursorEvents` lets clicks through it. `level: "status"` lifts it over the Dock,
  `activates: false` leaves the user's app in front on a click, `contentProtection` keeps it out of screen capture.
- **A third-party page shown first-party** — a scoreboard, a menu board — is the `external-view` plugin, listed in
  `native.plugins`: a webview over the window with a browser profile of its own, its top level held to the origins it
  was opened for while its frames load web content from anywhere, with an init script that runs in the top document
  only, `evaluate`, a trusted `sendKey`, `capture`, and `loadFailed` / `gone` (it reloads, or is rebuilt, by itself;
  the reason is `terminated` on macOS, and `rebuildFailed` when a rebuild failed and the view is closed, to be opened
  again) / `consoleMessage` events. Every method on Windows and Linux, where a visible view also holds the keyboard
  focus and no `consoleMessage` is sent; macOS 14+ lacks `sendKey`, `setMuted` and `capture`. A view opens only the
  exact origins `native.desktop.externalView.allowOrigins` lists (none without it), over the calling page's own window:
  its own `allowOrigins` narrow within them, and opening it again while it is open never adds one. Closed, its id opens
  again for any listed origins with the same profile, which belongs to the id. `evaluate` and `initScript` need
  `desktop.externalView.evaluate: true`, `sendKey` needs `desktop.externalView.sendKey: true`.
