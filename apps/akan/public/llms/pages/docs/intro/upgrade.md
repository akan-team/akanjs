# Upgrade to 4.0

- Source: /docs/intro/upgrade
- Mirror: /llms/pages/docs/intro/upgrade.md
- Section: docs
- Category: Introduction
- Priority: P0

## Headings

- Upgrade from 3.5 to 4.0 (#upgrade)
- Before You Start (#before-you-start)
- Upgrade Steps (#steps)
- Removed Names (#removed-names)
- Check By Hand (#check-by-hand)
- Changed Without A Code Change (#behaviour)
- From 4.0.0 To 4.0.1 (#from-4-0-0)
- Verify (#verify)

## Content

### Upgrade from 3.5 to 4.0

4.0 moves the toolchain onto Bun 1.5: Bun lints and formats, and Biome leaves. It also removes the names earlier releases deprecated. Follow this page from top to bottom; most of the work is two commands.

Change

What it means

- Bun 1.5: Bun 1.4 is no longer supported. `akan` refuses to start on it and says to run `bun upgrade`.

- bun lint: Lint reads `oxlint.config.ts`. `akan lint` and `akan verify` refuse a workspace without one.

- bun fmt: Formatting reads the `[fmt]` table in `bunfig.toml`. Biome and `biome.json` leave the workspace.

- Signal tests: They run in a sandbox: secrets become stand-ins, and a connection to an outside host is refused.

- Removed names: Names deprecated in 3.2 or earlier are gone from `akanjs`. Typecheck points at each use.

- Render queue: The render worker's concurrency cap is removed, with its env variables, codes and metrics.

### Before You Start

**Be on 3.5 and green.** Upgrade to 3.5 first, and get `akan verify` to pass there, so that what fails afterwards is from 4.0.

**Install Bun 1.5 everywhere.** Run `bun upgrade` on every machine that runs `akan`, and change each Bun pin: deploy scripts, Dockerfiles, CI images and a `docker.image` you set yourself.

**Commit everything first.** Start from a clean working tree on its own branch. The upgrade makes two large, mechanical commits, and they should hold nothing else.

### Upgrade Steps

Run these in order from the workspace root. The two commits keep the repair's edits and the reformatting apart, so each can be reviewed.

**Terminal**

```bash
bun upgrade
akan update
akan update-library util
akan update-library shared
akan repair lint
git add -A && git commit -m "chore: akan 4.0, lint and format on bun"

bun install
bun fmt --no-script
git add -A && git commit -m "style: bun fmt"

akan lint-all
akan agent install
```

Step

- akan update: Moves the CLI, the Akan.js packages and `@types/bun` up.

- akan update-library <lib>: Merges the release into `libs/util` and `libs/shared`, if you have them. Resolve the conflicts it lists.

- akan repair lint: Moves lint and formatting off Biome in one run, and lists what it left for you. Commit what it changed.

- bun install: Takes Biome out of `node_modules`.

- bun fmt --no-script: Formats once. Imports and classes move; under 1% of files also change layout (71 of 8,890). Commit it on its own.

- akan lint-all: Shows what lint still finds across the workspace.

- akan agent install: Rewrites the agent guide, which still names Biome in the older release's copy.

What akan repair lint changes

File

- oxlint.config.ts: Written with `akan.compose(akan.base, akan.typeAware)` from `@akanjs/devkit/lint`.

- bunfig.toml: Gets the `[fmt]` table, with the Biome formatter settings that differed carried into it.

- biome.json, @biomejs/biome: The file is deleted and the dependency leaves `package.json`.

- .husky/pre-commit: Rewritten to `bun fmt --no-script --staged` and `bun lint`, and git's `core.hooksPath` set so it runs.

- .vscode/settings.json, .devcontainer/devcontainer.json: Pointed at the Akan.js extension, which formats through `bun fmt`.

- biome-ignore: Each comment becomes `// eslint-disable-next-line akan/<rule> -- <reason>` or `// prettier-ignore`.

**It is safe to run again.** A second run changes nothing.

**It formats nothing by itself.** It prints how many files differ. `akan repair lint --reformat` formats in the same run, which leaves both changes in one working tree.

**Run `bun install` before formatting.** Without `node_modules`, classes stay as written and the check passes on them.

### Removed Names

Run `akan verify <app-or-lib>`: typecheck reports each use of a removed name. Replace it as below.

Removed

Write instead

- Logger#log(), Logger.log(): `.info()`, the level they already wrote at.

- cookieHeaderHasAuthToken(header): `CookieJar.parse(header).names().some(isAuthTokenKey)`, from `akanjs/common`.

- readAuthToken(read): `readSessionToken(jar).token`, which also tells a duplicated session cookie apart.

- parseCookieHeader(header): `CookieJar.parse(header)` from `akanjs/common`. It keeps every copy of a duplicated cookie.

- FetchPolicy.cache, FetchPolicy.onError, FetchPolicy.partial: Nothing: they had no effect. Cache with `query(T, { cache })`, and catch the call's rejection.

- PageErrInstance, ErrInstance: `Err` from `akanjs/common`.

- PageErrConstructor: `ErrConstructor` from `akanjs/common`.

- countDocuments(query): `count(query)` on the model.

- @Transaction(): Wrap the method body in `this.transaction(async () => …)`, which every service has.

- AppWsData.cookies: Read `jar` on the websocket's data.

- AgentRequestContext: `AgentTurnContext`. `AgentRelayPolicy.apply` takes only that; build one with `AgentMeter.turnOf(account, { ip })`.

- `.body()` on a slice: `.search()`. A slice is loaded with no request body, so a `.body()` argument never arrived.

A lint plugin or script that imported `@akanjs/devkit` internals also loses `biome.base.json`, the `.grit` plugin files, `FileEditor`, `selectModel` and the `getRelatedCnsts` helpers. Nothing replaces them.

### Check By Hand

`akan repair lint` lists what it could not decide for you. Go through its list, and these:

**CI and scripts.** A step that ran `biome ci` runs `bun lint --no-script --type-aware` and `bun fmt --no-script --check`. Look in `package.json` scripts and `.github/workflows`.

**Your own rule levels.** A level the workspace set in `biome.json` goes into `oxlint.config.ts` as a third layer, under the rule name the report gives.

**Suppressions the repair could not place.** A `biome-ignore` with no finding under it is deleted or moved, and a `biome-ignore-start` range becomes an `eslint-disable` and `eslint-enable` pair.

**Formatter settings with no counterpart.** An override's own line width, a JSON or CSS formatter option, and a `[fmt]` table that already existed, which is left as it is.

**A lib's tsconfig.** A `tsconfig.json` whose `references` name a missing `./tsconfig.spec.json` fails the typed lint pass with "Invalid tsconfig". `akan doctor` names it: delete the entry.

**Signal tests.** One that reached a real provider stubs the host with `stubOutbound`, or runs by hand with `akan test <target> --live`. A value the test itself uses from `env.server.testing.ts`, such as a password, goes into `configureSignalTest({ env })`.

**A 3.x copy of the shared library.** Its root admin spec signs in with the password the testing env held, which is now a stand-in. Port 4.0's `admin.signal.spec.ts`, which makes its own.

**The editor.** Install the Akan.js VS Code extension (`akanjs.akan`), which formats TypeScript and JSON through `bun fmt`. The Biome extension is no longer used.

The render queue

Nothing replaces the render worker's cap. It was off unless you set its variables, so most apps change nothing; a deployment that did set them cleans up three things.

Name

- AKAN_RSC_WORKER_MAX_CONCURRENCY, AKAN_RSC_WORKER_MAX_QUEUE: Ignored. Every render starts as it arrives, as in an app that never set them. Remove them.

- renderQueueFull, renderQueueTimeout: No longer answered: a full render queue gave a 503 and a busy page, and both are gone.

- akan_rsc_render_*: The queue's five metrics and `queueMs` on the request line are gone. `akan_rsc_renders_pending` stays.

### Changed Without A Code Change

These need no edit, but the workspace behaves differently after the upgrade.

Area

What changed

- NODE_ENV: Read when `akan` runs. `NODE_ENV=production akan start` now builds production bundles, without Fast Refresh.

- engines: `akanjs` and `@akanjs/cli` declare `bun >=1.5.0`, so the CLI stops on an older Bun before any command.

- Docker image: The default is `oven/bun:1.5.0-slim`, pinned by digest. An app that sets `docker.image` keeps its own.

- Import and class order: Imports sort built-ins, packages, then relative paths; classes follow Tailwind's order.

- Unused imports: Reported as an `eslint/no-unused-vars` error, no longer removed for you.

- Typed lint rules: Rules that read types, such as `typescript/no-floating-promises`, run in `akan verify` only.

- Commit hook: Checks a file's staged part and stops the commit if it is not formatted, instead of staging the whole file.

- POSTGRES_URL ?max=: Now sizes the connection pool. It opened one connection before, so expect that many connections.

- Field defaults: A stored document missing a field reads its declared default in a `select` read too, where it read `null`.

`typescript` stays on 6: the framework's tooling needs its compiler API, so do not move the dependency to 7. To typecheck with Bun's faster `bun check` instead, set `"akan": { "typechecker": "bun" }` in the root `package.json`.

### From 4.0.0 To 4.0.1

4.0.1 drops the switches and shapes that kept an older release's behaviour. `akan verify` reports a removed name. It cannot see an environment variable, an error matched by its text, or a list that grows too long.

Removed

Instead

- AKAN_UNGUARDED_ENDPOINTS=open: Ignored: an endpoint with no guards is refused. Give each one `guards`, `[Public]` to open it.

- AKAN_ALLOW_DERIVED_JWT_SECRET=1: Ignored: outside `local` a server boots only with `JWT_SECRET` or `security.jwtSecret`.

- AKAN_PUBLIC_LOG_LEVEL=log, LogLevelInput, Logger.normalizeLevel: `info` and `LogLevel`. The log query's `level=log` matches nothing.

- SYNC_DOMAIN: `AKAN_PUBLIC_SYNC_NAVIGATION`.

- A list argument of over 10,000 items: Refused with 400 `base.error.tooManyItems`. Give the argument its own `{ maxItems: 50_000 }`.

- SignalDeclarationErrorCode: Has `invalidArgOption` too: a `switch` that covers every code gains the case.

- SQLITE_BUSY, CONNECTION_CLOSED, ECONNREFUSED: `DatabaseUnavailableError.is(error, "databaseLocked" | "databaseUnreachable")`. The error of the driver is its `cause`.

- SQLITE_CONSTRAINT_UNIQUE, 23505: `AkanError.is(error, "duplicateKey")`. A `DuplicateKeyError` names its `index` and `fields`, never the value.

- PostgresDatabase.getConnection().client: The connection's `execute` and `prepare`. The server keeps one postgres.js instance per connection.

- SolidQueue.claimJob, SqliteDatabase.vacuum: Both answer a promise now: `await` them.

- export default function Page, assertGuardOnChain: Fails the build and the load. Write one `page()`, `layout()` or `rootLayout()` chain; each named export is a stage.

- @Try(), MethodWrapDecorator: Catch the error in the method: `catch (error) { this.logger.warn(…); return null; }`.

- "prompt-with-rationale": A new value of the camera's permission: a type of your own or a `switch` over every value gains it.

- akan create-*: Refused over files that are there, which it used to replace. Edit them, or delete them first to start over.

In libs/shared and libs/util

Only an app that calls these itself, or keeps its own copy of the library, changes anything.

Before

Now

- firebase-admin: Not used by the library. Remove the package, or call `initializeApp` yourself where your code imports it.

- User.addBadgeCount(), User.subBadgeCount(): `userService.addBadgeCount(userId)` or `userModel.addBadgeCount(userId)`, and `subBadgeCount` the same way.

- SignCode.maxCodeFails: `maxCodeTries` for one code, `maxDailyCodeMisses` for an account and day.

- SignCode.registerEmailCode: Counts no mail anymore. An app that sends codes itself calls `countEmailSend(address)` first.

- SignChallenge.isSigninLocked: `takeSigninTry(accountId, ip)`. Hand the try it answers to `failSignin` or `clearSigninFailures`.

- LexicalDemo, /lexicalDemo: Nothing: a demo that every app served in development.

- subscribe: (id, onFrame) => …: For `useYjsRelay`, pass on the third argument, `events`, so an editor catches up after a lost line.

- router.replace(option.unauthorize): `router.redirect(…)` in your copy of `webkit/cookie.ts`, or a phone app shows an error on the way to sign-in.

New defaults

Area

What changed

- Uploaded pictures: Stored without the place they were taken. `upload: { keepPhotoPlace: true }` keeps it.

- A sign-in address: New ones are stored in lower case, and any spelling finds an older one. Your own exact lookup needs `spellAccountId`.

- A query with retry: Each try gets 15 seconds. Declare a longer `timeout`, or name `retry.tryTimeout`, for a slower one.

- <Image width>: Never offered wider than the screen. One that scrolls sideways names its size: `sizes="1600px"`.

- The page cache: A visitor with only analytics cookies is served from it. `AKAN_ROUTE_CACHE_TRACKING_COOKIES=off` undoes that.

- An outside service's refusal: Let past an endpoint, `RestClient`'s error answers 502, not its 401 or 404. What your code catches is the same.

Names marked @internal

`akanjs` also exports names only the framework itself needs. Your editor now shows `@internal` when you point at one. They still work, but a patch may change one and a major may drop it. If your app needs one, open an issue, so that it gets a page instead.

### Verify

The upgrade is done when these four pass for every app and library.

Command

- akan lint-all: Every app and library lints clean under the new rules.

- akan verify <app-or-lib>: Syncs, lints with the typed rules, typechecks and builds. Run it until it prints `verify ok`.

- akan doctor: Names `akan repair lint` while a `biome.json`, the dependency or a Biome hook is left.

- akan test <app-or-lib>: The suite still passes on Bun 1.5.

Format & Lint

The rules, the suppression comments and where the configuration lives.

Error Codes

Every code the framework answers with, for callers that branched on a message.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.

