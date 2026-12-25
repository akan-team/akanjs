# App Config

- Source: /docs/core/config
- Mirror: /llms/pages/docs/core/config.md
- Section: docs
- Category: Core Concepts
- Priority: P0

## Headings

- App Config (#app-config)
- Config Shape (#config-shape)
- Application Env (#app-env)
- Server Option (#server-option)
- Routes and Domains (#routes)
- Web Surfaces And Prefixes (#web-surfaces)
- Native Apps (#native)
- Images And Public Env (#images-env)
- Secret Files (#secret-files)
- Build And Runtime (#build-runtime)
- Pipeline (#pipeline)
- Workspace Config (#workspace-config)
- Defaults And Rules (#defaults)

## Content

### App Config

akan.config.ts is the app-level settings file. You do not need to understand every option on day one. Start with an empty file, then add only the fields your app actually needs.

**apps/myapp/akan.config.ts**

```ts
import type { AppConfig } from "akanjs";

const config: AppConfig = {};

export default config;
```

This is the whole key set. Every one of them has a default that a working app can live with, and the slides below cover the ones you are most likely to change:

- routes (AkanRouteConfig[]): Public domains for the app, optionally split per client with basePath.

- api ({ prefix, websocketPrefix }, default /api, /ws): Where signal endpoints and the websocket upgrade are mounted. Baked into every client bundle.

- web (boolean | { csr: boolean }, default true): Which web surfaces the build produces and the app mounts at boot.

- i18n ({ defaultLocale, locales, localePrefix }, default en, ["en", "ko"]): The locale segment every route sits under. defaultLocale must be one of locales.

- native (AkanNativeAppConfig): The iOS, Android and desktop app: its identity, platform settings and targets.

- images (AkanImageConfig, default webp, quality 75): Allow-list, sizes, and limits for the image optimizer. A remote host not listed is refused.

- publicEnv (string[], default []): Extra process.env names the browser build may inline, beyond the built-in AKAN_PUBLIC_* pattern.

- secrets (string[], default []): Globs for files that cannot live inside env.server.*.ts. Shipped by upload-env and git-ignored.

- assets ({ pruneFonts, keepFonts, webOnly }, default true, [], []): How akan build trims the public/ copy it ships. Source trees are never touched.

- syncPageLibs (string[] | boolean, default false): Which library page folders this app mounts as its own routes.

- plugins (AkanPlugin[], default []): Akan plugins this app contributes, read live by the CLI.

- pipeline (AppPipelineConfig, default build → docker → deploy): The stages Akan Cloud runs to build and deploy this app, in order.

- docker (string | DockerImageConfig, default oven/bun:1.5.0-slim@sha256:…): A whole Dockerfile as a string, or the parts akan build assembles one from.

- database ({ modes: DatabaseMode[] }, default { modes: ["single"] }): The modes the build can run in; each deployment picks one with AKAN_DATABASE_MODE.

- externalLibs (string[], default []): Packages kept as production runtime dependencies instead of being bundled.

- trustedDependencies (string[], default []): Packages whose install scripts bun install --production runs, in the image and in a desktop app's server.

- bin (Record<string, { [platform]: AkanBinSource }>, default {}): Executables every desktop build and the image carry, per platform, first on PATH.

- workers (Record<string, string>, default {}): Entry files akan build bundles apart from the server; AppWorker.spawn(name) runs one as a process of its own. A lib's config takes it too, for every app that depends on the lib.

- barrelImports (string[], default akanjs + workspace): Barrel paths Akan flattens while scanning and bundling.

- optimizeImports (string[], default built-in list): Extra packages whose imports the client build rewrites to the exact source file.

Start small

Most defaults are already prepared, so an empty config is valid.

Add only what changes

Define only the parts your app actually needs to customize.

One source of truth

CLI commands, production builds, and native app commands all read this file.

### Config Shape

The default export can be a plain object or a function. Use an object for most apps. Use a function only when the config needs app metadata while it is being loaded.

**Code**

```ts
import type { AppConfig } from "akanjs";

const config: AppConfig = {
  routes: [{ domains: { main: ["www.example.com"] }, basePath: "store" }],
};

export default config;
```

Object config

**Code**

```ts
import type { AppConfig } from "akanjs";

const config: AppConfig = (app) => ({
  native: {
    appName: app.name,
    appId: "com.example.app",
  },
});

export default config;
```

Function config

Akan treats config as partial settings. Missing fields are filled with framework defaults.

### Application Env

akan.config.ts describes how the app is built and routed. The env/ folder describes the actual values the app uses at runtime, such as public client keys, server-only options, and environment-specific service settings.

**env/env.client.local.ts**

```ts
import type { AppClientEnv } from "./env.client.type";

export const env: AppClientEnv = {
  google: {
    mapKey: "local-map-key",
  },
} as const;
```

**env/env.server.local.ts**

```ts
import type { ModulesOptions } from "../lib/option";
import { libEnv } from "./env.server.type";

export const env: ModulesOptions = {
  ...libEnv,
  hostname: null,
  security: {
    verifies: [["password", "phone"]],
    sso: {},
  },
};
```

File

- env.client.*: Public-safe values for client code, such as map keys, site keys, or feature switches.

- env.server.*: Server-only values: server options, connection settings, private service configuration. `akan build` leaves the secret ones out of the image; the deployed server reads each from an environment variable (`akan secret-env <app>` lists them).

- local, testing, debug, develop, main: Suffixes chosen by AKAN_PUBLIC_ENV: your machine, tests, two shared stages, production.

- env.server.ts: Picks the current environment's file. Git tracks it: options every environment shares go here, secrets never.

- env.client.type.ts: The shape of the client values, so a missing or misspelled one is caught while coding.

- env.server.type.ts: Generated: the libraries' own defaults, as `libEnv`. `akan sync` writes it, so put nothing here.

Client env and publicEnv are different. env.client.* stores app values for each environment, while publicEnv only allows selected process.env names to be exposed to browser builds.

Git ignores every other server env file, so a team mate's clone never sees an option you set there. Spread one that all environments share over the chosen file:

**env/env.server.ts**

```ts
// …the imports and envConfigs the file already has
export const env = {
  ...envConfigs[currentEnv as keyof typeof envConfigs],
  signup: { activateVerifies: [] },
};
```

### Server Option

lib/option.ts wires env/ values and akan.config.ts's build into the runtime: use objects, signal middleware, adaptor overrides, web proxies, the MCP server, the agent relay's access policy and its LLM. Every library brings its own option.ts, read in mount order with the app's last, so an app tightens what a library declared without restating it.

**lib/option.ts**

```ts
import { AkanOption } from "akanjs/server";
import type { LlmOption } from "akanjs/service";

import { SignedIn } from "../srvkit";
import type { LibOptions } from "./srv";

export type ModulesOptions = LibOptions & {
  llm?: LlmOption;
};

export const option = new AkanOption<ModulesOptions>()
  .setLlm((options) => options.llm ?? {})
  .setAgentAccess(SignedIn)
  .setMcp({ instructions: "Domain tools for the app. Start from taskInTodo." });
```

Stage

- setLlm: apiKey, model, and host for whichever adaptor holds LlmAdaptorRole.

- setAgentAccess: Guards (ANDed) for spending the LLM key via runAgentTurn; with none, every call is refused.

- setMcp: MCP server settings: instructions, readOnly, auth, and the signals or entries kept off /mcp.

- use, applyMiddleware, applyAdaptor, applyWebProxy: Register env-derived use<T>() singletons, signal middleware, adaptor overrides, web proxies.

Read the LLM key from the env object, never write it in option.ts: env.server.* is gitignored, this file is not.

Each of these has an env spelling too (AKAN_MCP_*, AKAN_AGENT), for a deployment that must configure what the source does not. A value written in option.ts wins over the env of the same name.

### Routes and Domains

routes is where you list the public domains for the app. If your app has several clients, each route can also name the client with basePath. The multi-client page explains that structure in detail; here we focus on the config fields.

**apps/myapp/akan.config.ts**

```ts
import type { AppConfig } from "akanjs";

const config: AppConfig = {
  externalLibs: ["shiki"],
  routes: [
    { domains: { main: ["www.akanjs.com", "akanjs.com"] }, basePath: "akanjs" },
    { domains: { main: ["soft.akanjs.com"] }, basePath: "soft" },
    { domains: { main: ["office.akanjs.com"] }, basePath: "office" },
  ],
};

export default config;
```

- basePath (string): The client this route opens and its first page folder; without one, the route is the app.

- domains (Record<branch, string[]>, default {}): Hosts that open this route, keyed by branch: debug, develop, main, or any key you add.

If you declare basePath, the page folder must follow the same name. See Multi Client for the full page layout rule.

### Web Surfaces And Prefixes

web decides which web surfaces the build produces, and api decides where the server mounts its endpoints. Both are declared here rather than only in main.ts, because both are baked into the client bundles: a prebuilt CSR shell or a native app never reaches a server that could tell it otherwise.

**apps/myapp/akan.config.ts**

```ts
import type { AppConfig } from "akanjs";

const config: AppConfig = {
  web: { csr: false },
  api: { prefix: "/backend", websocketPrefix: "/socket" },
};

export default config;
```

- web (boolean | { csr: boolean }, default true): true builds SSR and CSR, false is API-only, and { csr: false } drops only the CSR shell.

- api.prefix (string, default /api): Where signal endpoints are mounted; read it back with getApiPrefix() from akanjs/base.

- api.websocketPrefix (string, default /ws): Where the websocket upgrade sits; read it back with getWsPrefix().

Never write either prefix as a literal; new AkanApp({ prefix, websocketPrefix }) still overrides both for the server and every page it renders.

AKAN_SSR and AKAN_CSR narrow the same choice at boot, and can only narrow it: a deployment cannot switch on a surface the build left out. akan start ignores web entirely, so the dev surface stays whole.

A native app ships the CSR shell, so web: { csr: false } and a native section do not go together — drop the native section or leave CSR on.

### Native Apps

native describes the app the Android, iOS and desktop commands build from this app's CSR client: its name, package id, version, permissions and plugins. A value only one platform reads sits in that platform's section, ios, android or desktop.

**Native config**

```ts
const config: AppConfig = {
  native: {
    appName: "Example",
    appId: "com.example.app",
    version: "1.0.0",
    buildNum: 1,
    indexPath: "/explore",
    icon: "public/icon.png",
    splash: "public/splash.png",
    permissions: ["camera", "push"],
    plugins: ["iap"],
    deepLinks: { schemes: ["example"], domains: ["example.com"] },
    ios: { teamId: "TEAMID" },
    android: {
      googleServices: "secrets/google-services.json",
      sha256CertFingerprints: [
        "00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00",
      ],
      files: { "res/raw/chime.mp3": "public/chime.mp3" },
    },
  },
};
```

An app without basePaths leaves basePath out, and an app that ships one native app needs no targets. So the shortest config for a desktop app that carries the app's server is this:

**native without basePath**

```ts
const config: AppConfig = {
  native: { desktop: { server: true } },
};
```

When the first page is not /, add indexPath beside it: native: { indexPath: "/board", desktop: { server: true } }. When one platform starts elsewhere, give that platform section its own: native: { indexPath: "/mobile", desktop: { indexPath: "/", server: true } } opens the phones on /mobile and the desktop app on /.

Targets

targets builds several native apps from one Akan app, such as a store app and an admin app that each open their own basePath. A target takes every field of native but targets, and its own values win.

Objects (deepLinks, updates, ios, android, desktop and the objects inside them) merge key by key, while lists, icon, splash and every other value are replaced, so a target's permissions replace native's instead of adding to them.

Without targets the app has one target, named default, or named after the app and opening that basePath when routes declares one with the app's name.

**native.targets**

```ts
const config: AppConfig = {
  routes: [
    { domains: { main: ["store.example.com"] }, basePath: "store" },
    { domains: { main: ["admin.example.com"] }, basePath: "admin" },
  ],
  native: {
    appId: "com.example.store",
    permissions: ["push"],
    targets: {
      store: { basePath: "store" },
      admin: {
        basePath: "admin",
        appName: "Example Admin",
        appId: "com.example.admin",
        permissions: ["camera", "push"],
      },
    },
  },
};
```

- basePath (string): The client the app opens, a basePath routes declares. An app without basePaths leaves it out.

- serverUrl ({ debug?, develop?, main? }, default the routes' domain for basePath): The origin a build for that env calls, else <app>-<env>.<serveDomain>. AKAN_PUBLIC_SERVER_URL wins over it.

- allowedServerOrigins ({ debug?, develop?, main? }): https origins, exact or https://*.<domain>, that setServerOrigin may switch a build for that env to. Written into the page, so an update changes them.

- indexPath (string, default /): Start path, unless the app was left under six hours ago by the account signed in now, which opens on the stack it was left on; also where a deep link's stack and a back with no history fall back to. ios.indexPath, android.indexPath and desktop.indexPath win on their platform.

- appName (string, default the app name): Display name of the native app.

- appId (string | { default?, ios?, android?, macos?, windows?, linux? }, default com.<repo>.<app>): Android applicationId and iOS bundle id; one per platform when the store listings already differ.

- fileName (string, default the app folder name): Name of the executables and archives: letters, digits, `.`, `_` and `-`.

- version (string, default 0.0.1): User-facing app version, written to Android versionName and iOS MARKETING_VERSION.

- buildNum (number, default 1): Store build number, written to Android versionCode and iOS CURRENT_PROJECT_VERSION.

- icon (string | { image, backgroundColor? }): A square PNG relative to the app folder, or it with the color behind its transparent areas.

- splash (string | { image?, backgroundColor?, autoHide?, timeout? }): A PNG shown centered at launch, or the launch screen's image, color and when it hides. The splash stays until the first page is drawn, loading fallbacks gone; autoHide: true hides it as soon as the document loads instead.

- backgroundColor (string | { light, dark }, default white / black): What a window and an external view show before their page paints, and the splash's default color.

- permissions (camera | contacts | location | push | speech, default []): Native permission hints; each activates the matching plugin's native configuration.

- plugins (string[], default []): Runtime plugins beyond the ones the permissions bring: a builtin id (iap), a folder, or the id of a lib's plugin with an outside library.

- values (Record<string, string>, default {}): Texts for the placeholders in your plugins and their libraries, such as a vendor's key.

- deepLinks.schemes (string[]): Custom URL schemes such as example://.

- deepLinks.domains (string[]): App-link and universal-link hosts, normalized to the bare host.

- incoming ({ page, share: { text?, links?, files?, maxFiles? } }): What other apps may share with this one, and the route that shows it. Android.

- updates ({ url, publicKeys, revokedKeys?, channel?, readyTimeout?, report?, automatic? }): Where installed apps find new releases. Each updates itself: a phone from its next start, a desktop app as it quits.

- updates.url (string): A static base URL, such as a storage bucket, holding what akan publish-update writes; https in a release build.

- updates.publicKeys (string[]): 1–3 keys from akan update-keygen, signing key first; a key revokes only those before it. publicKey is the one-key form, never beside it.

- updates.revokedKeys (string[]): Up to 16 keyIds every release revokes, kept here so a release from a fresh checkout revokes them too. A build trusts none of them.

- updates.channel (string, default the --env it is built with): The channel the app follows; unset, only releases of the env it was built with. A pilot target names its own.

- updates.readyTimeout (number, default 10000): ms a release on trial has to load its first page (on a phone, in front) or be rolled back. Closed earlier, it gets two more starts.

- updates.report ({ url: string }): Where an app, phone or desktop, posts what became of each release, such as a rollback, so rollback rates are visible. Unset sends nothing.

- updates.target (string): The release target a desktop binary is built for; a release signed for another target is refused.

- updates.automatic (boolean, default true): A desktop app checks in the background and installs a release as it quits. false leaves both to its updates calls.

- devtools (boolean, default false): The web inspector in a release build too: internal test targets only.

- ios.teamId (string): Apple Developer Team ID for apple-app-site-association; universal links need it.

- ios.infoPlist (Record<string, AkanNativeValue>): Info.plist keys added to the iOS app.

- ios.entitlements (Record<string, AkanNativeValue>): Entitlements added to the iOS app.

- ios.privacy ({ tracking?, trackingDomains?, collectedDataTypes?, accessedApis? }): The app's part of the privacy manifest, PrivacyInfo.xcprivacy, which an App Store upload requires.

- ios.files (Record<string, string>): Files copied into the app bundle, keyed by their path there; the value is app-relative.

- ios.hideFormAccessoryBar (boolean): Leaves out the bar WebKit shows above the keyboard for a focused field, which a page cannot hide. Default false.

- android.sha256CertFingerprints (string[]): assetlinks.json signing fingerprints: debug for a local build, release for Play Store.

- android.googleServices (string): The google-services.json FCM push reads, relative to the app folder.

- android.push ({ channel?, smallIcon?, color? }): The channel pushes arrive in, the status bar icon (an app-relative PNG) and the accent color.

- android.autoplay (boolean, default false): Media plays with sound without a tap first, as it does on iOS and the desktop.

- android.targetSdk (36 | 37, default 36): The Android version whose rules the app follows. Keep 36 if a page calls a server on the local network, or if the app reads all contacts.

- android.manifest (string[]): XML added at the <manifest> level, with the applicationId placeholder filled in.

- android.application (string[]): XML added inside <application>.

- android.activity (string[]): XML added inside the app's activity.

- android.files (Record<string, string>): Files copied into the app, keyed res/<type>/<file> or assets/<path>; the value is app-relative.

- desktop.server (boolean | { omit?, profile?, modules?, env?, restart?, watchdog?, migrate? }, default false): Carries the app's server on loopback, the only backend its pages call; switching takes a reinstall. The object form carries it with some changes, the keys below.

- desktop.server.omit (string[]): Packages only the image needs, left out with what only they pull in; the server's own bundle must not import them.

- desktop.server.profile (string): Bundles env/env.server.<env>.<profile>.ts in place of the environment's own file; the build refuses one holding a secret-named value.

- desktop.server.modules (string[]): What the server mounts, as AKAN_MODULES: module names, or @edge for every module whose serve() lists edge.

- desktop.server.env (Record<string, string>): Variables the server starts with over the image's, readable by anyone on the computer; secret-named ones and the stage's own are refused.

- desktop.server.restart ("forever" | number, default 5): Crashes in a row before the app gives up on its server; "forever" for a screen nobody attends.

- desktop.server.watchdog (boolean | { intervalMs?, failures? }, default false): Asks the server's health route every intervalMs (10000) and restarts it after failures (3) missed answers.

- desktop.server.migrate (boolean | { from: string }, default false): Applies the data migrations a computer has not run before the server serves; { from } leaves out those before that id. Without it none runs there.

- desktop.recovery ("errorPage" | "reload", default "errorPage"): "reload" reloads a crashed page every time, relaunches the app and opens no dialog, share sheet, download or link for a page; "errorPage" shows an error page.

- desktop.window ({ fullscreen?, skipTaskbar?, frameless? }): Opens the main window from its first frame fullscreen, without a taskbar button (Windows, Linux), or without a title bar and border (frameless).

- desktop.screenCapture ("picker" | "auto", default "picker"): "auto" (Windows) shares the first screen without a picker; leave it off in an app that asks for a camera.

- desktop.webview2 ("bootstrapper" | "standalone", default "bootstrapper"): Windows setup: "bootstrapper" downloads the WebView2 Runtime where none is installed; "standalone" carries the whole runtime (~200 MB) for a PC offline at install.

- desktop.publisher (string, default the app name): Who publishes the app: on Windows the installed app's Publisher and its executable's company name, in a .deb its Maintainer.

- desktop.externalView.allowOrigins (string[], default []): The exact origins (scheme://host[:port], no path or wildcard) an external-view may be opened for; a view's own allowOrigins narrow within them. With none, no view opens.

- desktop.externalView.evaluate (boolean, default false): Lets a page run script in an external view: evaluate and open's initScript.

- desktop.externalView.sendKey (boolean, default false): Lets a page type into an external view with sendKey.

- targets (Record<string, AkanNativeSettings>, default { default: {} }): Several native apps from one Akan app; each takes the fields above, without targets.

Firebase app registration and the stores must use the same appId.

ios.files and android.files copy app-relative source files into the app, keyed by where they land, such as a notification sound at res/raw/chime.mp3. Android FCM push reads google-services.json from android.googleServices instead, and iOS needs no GoogleService-Info.plist because its push goes to APNs. Keep server service account JSON out of these file mappings. For platform setup steps, see

Native Setup

.

When a multi-client app needs a separate native app per client, give each a target with its own basePath. The Multi Client page shows that pattern.

### Images And Public Env

images controls the allow-list for optimized remote images. publicEnv is an allow-list for extra browser-visible environment variables beyond the built-in AKAN_PUBLIC_* pattern.

**images**

```ts
const config: AppConfig = {
  images: {
    remotePatterns: [{ protocol: "https", hostname: "asset.example.com" }],
    qualities: [75, 90],
    dangerouslyAllowSVG: false,
  },
};
```

**publicEnv**

```ts
const config: AppConfig = {
  publicEnv: ["AKAN_PUBLIC_FEATURE", "BUN_PUBLIC_*"],
};
```

publicEnv does not store values. It only says which environment variable names are safe to expose to browser builds.

### Secret Files

Some private values cannot live inside env.server.*.ts, such as service-account JSON, TLS certificates, or private key files. The secrets field lists glob patterns for these files so Akan ships them together with the env/ folder.

akan upload-env archives every matched file, and akan download-env restores them. Patterns are resolved relative to the app directory, and one declaration both deploys and git-ignores the files.

**secrets**

```ts
const config: AppConfig = {
  secrets: ["secrets/**/*", "certs/*.pem"],
};
```

publicEnv exposes variable names to the browser; secrets does the opposite. Only glob patterns live in config — the matched files stay local and git-ignored, so never commit their contents.

### Build And Runtime

The rest of the config is for the build system and the production image. Most apps never touch it, but it is where a package stays external, a font survives pruning, a library's routes join the app, and the image gains a system dependency.

**Build and runtime fields**

```ts
import { pushNotificationPlugin } from "./plugin/pushNotification.plugin";

const config: AppConfig = {
  externalLibs: ["shiki"],
  trustedDependencies: ["rclnodejs"],
  bin: {
    ffmpeg: {
      "linux-x64": { url: "https://files.example.com/ffmpeg-lgpl-linux64.tar.xz", sha256: "…", file: "bin/ffmpeg" },
      "darwin-arm64": { path: "tools/darwin-arm64/ffmpeg" },
    },
  },
  optimizeImports: ["custom-icons"],
  barrelImports: ["@acme/ui"],
  database: { modes: ["single", "cluster"] },
  assets: { pruneFonts: true, keepFonts: ["fonts/Assistant-*.woff2"] },
  syncPageLibs: ["shared"],
  plugins: [pushNotificationPlugin],
  preview: {
    signIn: ({ origin }) =>
      fetch(`${origin}/api/user/signin`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId: process.env.DEV_ACCOUNT_ID, password: process.env.DEV_ACCOUNT_PASSWORD }),
      }),
    examples: ["/memo/1"],
  },
  docker: {
    image: { amd64: "oven/bun:amd64", arm64: "oven/bun:arm64" },
    preRuns: ["apt-get install -y ffmpeg"],
    installRuns: ["rm -rf node_modules/onnxruntime-node/bin/napi-v6/darwin"],
    postRuns: ["echo after"],
    command: ["bun", "main.js"],
    crossBuild: true,
    env: { REGION: "seoul" },
    variants: {
      edge: { preRuns: [], profile: "edge", env: { AKAN_PUBLIC_OPERATION_MODE: "edge", EDGE_MODE: "camera" } },
    },
  },
};
```

- externalLibs (string[], default []): Unbundled packages, installed in production at the workspace-pinned version.

- trustedDependencies (string[], default []): Packages allowed to run their install scripts, for an addon that builds itself at install.

- bin (Record<string, { [platform]: AkanBinSource }>, default {}): { url, sha256, file? } or { path, file? } per platform, carried in a desktop app and, for Linux, the image, first on PATH.

- optimizeImports (string[], default built-in list): Extra packages the client build imports by exact file, so an icon set does not ship whole.

- barrelImports (string[], default akanjs + workspace): Extra barrels to flatten while scanning and bundling, for ones outside the workspace.

- database.modes (("single" | "multiple" | "cluster")[], default ["single"]): Every declared mode's drivers ship: multiple adds bullmq and ioredis, cluster also postgres.

- assets.pruneFonts (boolean, default true): Drops unreferenced fonts from dist's public/ copy; an optimize-on font's source goes too.

- assets.keepFonts (string[], default []): Font globs kept whatever the scan concludes, such as a URL assembled at runtime.

- assets.webOnly (string[], default []): Files and folders of public/ the web serves and no phone or desktop app carries.

- syncPageLibs (string[] | boolean, default false): true mounts every dependency lib with a page folder, an array only those; false unlinks all. A `routes` entry with a basePath can set its own.

- plugins (AkanPlugin[], default []): Read live by the CLI for runtime packages, native project setup, and public/ assets.

- preview ({ signIn?, examples? }, default {}): Read live by `akan preview`. `signIn({ origin, as })` returns the sign-in Response or the cookies by name, and every page opens with them; it reads the account from the environment. `examples` lists one concrete path per [param] route for `--changed`.

- docker (string | DockerImageConfig, default oven/bun:1.5.0-slim@sha256:…): A whole Dockerfile, or its parts: image, preRuns and postRuns around bun install, installRuns in its layer, command, crossBuild, baseSetup, env, libs, and variants for a second image.

A library's externalLibs, trustedDependencies and docker steps go into every app's image, or with docker.libs: "used" only into the apps that use it. Its assets.keepFonts, assets.webOnly and bin always go to the apps that use it. The generated image installs only ca-certificates, tzdata and tini, so an app that needs ffmpeg or a headless browser declares it.

**One image, several deployments.** With `["single", "cluster"]` the same image runs an edge site and a cloud cluster, and each deployment names its mode with `AKAN_DATABASE_MODE`.

**The server runs as uid 1000, the image's bun user.** It owns only `/workspace/sqlite`, `/workspace/local`, `/workspace/runtime`, `/workspace/data` and `/workspace/.akan/artifact/image-cache`. preRuns and postRuns still run as root, so `chown 1000:1000` a directory one makes for the server.

**installRuns prune what the image never loads.** They run in the `bun install` layer, so deleting from `node_modules` there shrinks the image; an `rm` in postRuns does not. Use them for a package that ships every platform's binary.

**crossBuild builds for another architecture without emulating Bun.** With `docker buildx build --platform linux/arm64` on an amd64 host, `bun install` runs on the build machine's architecture, and so does a dependency's lifecycle script. The build needs BuildKit.

**baseSetup: false leaves the base step to the image.** Without a layer cache, build that image once from `DOCKER_BASE_RUNS` in `@akanjs/devkit/akanConfig` (`DOCKER_BASE_PACKAGES` lists its packages), name it in `image` and tag it by the steps it ran.

**env sets the image's defaults.** The image starts with them unless the deployment says otherwise. They are tracked and readable in the image, so never a secret, and `bun main.js` on a host does not get them.

**variants writes a second image.** Each entry becomes `Dockerfile.<name>`, the app's `docker` with each field it names replaced whole: `preRuns: []` drops the app's steps. Its `env` merges key by key, and a library's steps reach every variant.

**A variant's profile gives that image its own server env.** `profile: "edge"` sets `AKAN_ENV_PROFILE=edge` in `Dockerfile.edge`, and its server reads `env/env.server.<env>.edge.ts` instead of the environment's own file. A profile file may hold no secret, so its image needs none.

**The build writes a .dockerignore.** A build started by hand in `dist/apps/<app>` writes its database beside `main.js`, so `sqlite`, `local`, `runtime`, `data`, the image cache and `node_modules` stay out of the image.

**Tools edit the generated Dockerfile by its markers.** The file opens with `# akan:dockerfile 1` and each section with a `# akan:<section>` comment; the number rises when the sections change. `dockerfileLayoutOf` from `@akanjs/devkit/akanConfig` reads them; `dockerfileOf` there is the generator.

**A desktop app carries its own executables.** No `docker` step reaches it, so `bin` puts ffmpeg, or anything its server or native plugins spawn, in `ctx.binDir` and first on PATH. Ship a static LGPL build: `--enable-nonfree` builds are not redistributable.

A docker written as a string is the whole Dockerfile, taken verbatim. Nothing is merged into it — including the preRuns and postRuns your libraries declared, which are silently dropped rather than silently unapplied.

### Pipeline

`pipeline` lists the stages Akan Cloud runs for this app, in order. Without it the app runs `build`, `docker` and `deploy`; once you declare it, the list is the whole pipeline, so write those actions in it too.

**apps/web/akan.config.ts**

```ts
import type { AppConfig } from "akanjs";

const config: AppConfig = {
  pipeline: {
    after: ["api"],
    stages: [
      { use: "build" },
      {
        name: "Test",
        sh: "bun run akan test web",
        when: { changed: ["apps/web/**", "libs/**"] },
      },
      { use: "docker" },
      { use: "deploy" },
      {
        name: "Smoke",
        sh: "curl -fsS https://web.example.com/en",
        allowFailure: true,
      },
    ],
  },
};

export default config;
```

- stages (AppPipelineStageInput[]): This app's stages in order, the built-in actions included.

- env (Record<string, string>): Environment for every step of this app.

- after (string[]): Apps whose deploy comes before this one's; apps outside the build are ignored.

**A stage runs after the action before it.** A stage written before any action runs before the apps build, and one after `build` runs once every app's build is done.

**Actions keep their order.** `docker` needs a `build` before it, since the image is made from that build. When an app's action is skipped or fails, its later actions do not run, but `desktop-ota` follows the action before `ota` whatever `ota` does: a phone bundle and a desktop app are separate releases.

**A function sees the build.** `pipeline: (ctx) => ({ … })` reads `ctx.app`, `ctx.branch`, `ctx.trigger` and the build's other facts.

Stage Keys

A stage is a built-in action (`use`) or a shell stage (`name` with `sh` or `steps`). The tags say which kind takes each key.

- use ("build" | "docker" | "deploy" | "ota" | "desktop-ota", use): A built-in action. Each appears at most once per app, in this order; `ota` and `desktop-ota` run only when listed.

- targets (string[], use): `ota` and `desktop-ota`: native targets to pack. Default: every target with `native.updates`.

- platforms (("ios" | "android")[] | { os, arch }[], use): `ota`: phones to pack for, both by default. `desktop-ota`: required `{ os, arch }` entries, each packed on a host of that OS.

- name (string, shell, use): The name shown for the stage; a shell stage needs one.

- sh (string, shell): A bash script run as one step. Give `sh` or `steps`, not both.

- steps ((string | PipelineStepInput)[], shell): Commands run one after another, each its own step.

- env (Record<string, string>, shell): Environment for this stage's steps, over the app's and the workspace's.

- secrets (string[], shell): Pipeline secrets the steps receive as environment variables of the same name.

- when (PipelineWhen, shell, use): Run the stage only when every condition given holds.

- timeout (PipelineDuration, shell, use): Time limit for the whole stage: seconds, or `30s`, `10m`, `2h`.

- retry (number | { attempts, delay? }, shell): Total attempts for each step without a `retry` of its own, with an optional `delay` between them.

- retry (number, use): Total attempts of the action; a number only, with no `delay`.

- allowFailure (boolean, default false, shell, use): A failure of this stage does not fail the build.

- milestone (PipelineMilestone, shell, use): Progress label: prepare, build, verify, package, deploy or finish.

- id (string, shell, use): A stable id; it defaults to a slug of the name, or to the action.

- description (string, shell, use): A longer note shown with the stage.

Step Keys

An entry of `steps` is a command string or an object with these keys:

- sh (string): The bash command; a plain string in `steps` is this alone.

- name (string): The name shown for the step.

- cwd (string): Directory to run in, relative to the workspace root and never above it.

- env (Record<string, string>): Environment for this step, over the stage's.

- secrets (string[]): Secrets this step receives on top of the stage's.

- timeout (PipelineDuration): Time limit for this step.

- retry (number | { attempts, delay? }): Total attempts, with an optional `delay` between them.

- allowFailure (boolean, default false): A failure of this step does not fail its stage.

- skipExitCodes (number[]): Exit codes that end the step as skipped, along with the rest of its stage.

- id (string): A stable id within the stage.

When A Stage Runs

- branch (string | string[]): Patterns the build's branch must match.

- trigger (PipelineTrigger | PipelineTrigger[]): What may have started the build: push, redeploy, initial, rebuild or manual.

- changed (string | string[]): Path patterns, one of which changed since the branch's last good build.

**Patterns.** `*` matches within one path segment, `**` across segments and `?` one character. A leading `!` excludes, and case matters.

**When each is decided.** `branch` and `trigger` are decided when the plan is made, and `changed` just before the stage runs. With no earlier good build to compare against, every path counts as changed.

Environment Every Step Gets

Variable

- AKAN_CI_BRANCH, AKAN_CI_ENV, AKAN_CI_TRIGGER, AKAN_CI_BUILD_NUM, AKAN_CI_COMMIT: The build's branch, env, trigger, number and commit.

- AKAN_CI_APPS, AKAN_CI_APP: The apps the build covers, and the app a stage runs for.

- AKAN_CI_PHASE, AKAN_CI_STAGE, AKAN_CI_STEP: The ids of what is running.

- AKAN_CI_RESULT: How the build ended, for a `post` step.

- CI, AKAN_CI: Set on every step, so a script can tell it runs in a build.

**The narrower value wins.** A step's `env` beats its stage's, which beats the app's, which beats the workspace's.

**Some names are reserved.** `CI`, every `AKAN_CI_*` and shell names such as `PATH` or `HOME` cannot be set in `env` or used for a secret.

### Workspace Config

The `akan.config.ts` at the workspace root holds what spans every app: stages around all of them, the steps that close a build, the cloud the CLI talks to, and the repositories it mirrors apps to (`subspace`). It is typed `WorkspaceConfig`, and app or library settings stay in their own files.

**akan.config.ts**

```ts
import type { WorkspaceConfig } from "akanjs";

const config: WorkspaceConfig = {
  pipeline: {
    timeout: "1h",
    before: [
      {
        name: "Checks",
        parallel: [
          { name: "Lint", sh: "bun run lint" },
          { name: "Test", sh: "bun run test" },
        ],
      },
    ],
    after: [
      {
        name: "E2E",
        matrix: "apps",
        sh: "bun run e2e $AKAN_CI_APP",
        allowFailure: true,
      },
    ],
    post: {
      failure: [
        {
          name: "Notify",
          sh: "./scripts/notify.sh",
          secrets: ["DISCORD_WEBHOOK"],
        },
      ],
    },
  },
};

export default config;
```

- before (WorkspacePipelineStageInput[]): Stages that run before any app stage, one phase each.

- after (WorkspacePipelineStageInput[]): Stages that run after every app's last stage.

- post ({ success, failure, canceled, always }): Steps that close the build, picked by how it ended; `always` runs last.

- env (Record<string, string>): Environment for every step of the build, app stages included.

- timeout (PipelineDuration): Time limit for the whole build.

Like an app's, the root `pipeline` may be a function of the build, `(ctx) => ({ … })`, without `ctx.app`.

- cloud.host (string, default Akan Cloud): The cloud every cloud command talks to when it names no --host, such as a self-hosted one.

- subspace.pushableBranches (string[], default main, develop, debug): Branches akan subspace push mirrors from; another is refused, so a feature branch never reaches a mirrored repo.

Root Stage Kinds

Shape

Runs

- { name, sh | steps } — A shell stage, run once, as in an app.

- { name, parallel: [...] } — Shell stages side by side; `maxParallel` caps them, `failFast` stops the rest on a failure.

- { name, matrix: "apps", sh } — One copy per app of the build with `AKAN_CI_APP` set; `when.app` narrows the apps.

Built-in actions belong to apps, so a root stage never takes `use`.

Order Of A Build

Phases run one after another, and each waits until every stage of the one before has ended:

- before — Each root `before` stage, one phase apiece.

- before-build — App stages written before `build`.

- build — Every app's build, side by side.

- after-build — App stages written between `build` and `docker`.

- docker — Every app's image.

- after-docker — App stages written between `docker` and `deploy`.

- deploy — Every app's deploy, one at a time, in `after` order.

- after-deploy — App stages written after `deploy`.

- ota — Over-the-air packs of apps that list `ota`.

- after-ota — App stages written after `ota`.

- desktop-ota — Desktop app packs of apps that list `desktop-ota`.

- after-desktop-ota — App stages written after `desktop-ota`.

- after — Each root `after` stage.

- post — The steps for how the build ended, then `always`.

**App stages must stand on their own.** Never rely on what a root `before` stage left on disk: an app built from a repository mirrored out of this workspace (a subspace) carries only its own `akan.config.ts`, so the root stages never run there.

### Defaults And Rules

Akan resolves the final app config by merging your file with framework defaults. For a first app, keep these rules in mind before adding advanced options.

Environment values

Put runtime values in env/ before adding config fields. Use client env for public values and server env for private server options.

Routes

Skip routes until you need custom domains or multiple clients.

Native apps

appName defaults to the app name, appId defaults to com.<repoName>.<appName>, version defaults to 0.0.1, and buildNum defaults to 1. Pin a real reverse-DNS appId before you ship: a placeholder such as com.example.app has almost always been claimed in Apple's portal already.

Images

Remote images are blocked unless remotePatterns allow them. WebP and quality 75 are used by default.

i18n

Locales default to en and ko with en first, and defaultLocale must be one of locales. localePrefix: "as-needed" serves the default locale without its locale segment; the default, "always", keeps it on every URL. An iOS or macOS app draws the system's own controls, such as an alert's buttons, in these languages too.

Recommended order: start with an empty config, fill env/ values as the app needs them, add routes when domains are needed, add native when native apps are needed, and add advanced build options only after the default build is not enough.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Treat convention and generated-file rules as stronger than local style guesses.

