---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.1. Large downloads stream, one call uploads a file to any model, lists answer faster on SQLite and Postgres, a page downloads fewer files, desktop channels roll back from any computer, and an app update that cannot open its pages is put back.

**Upgrade notes**

- **Switches for older behaviour are gone.** Give every endpoint `guards` (`[Public]` to open one), set `JWT_SECRET` outside `local`, and write `info` where a log level was `log`. `AKAN_UNGUARDED_ENDPOINTS`, `AKAN_ALLOW_DERIVED_JWT_SECRET` and `SYNC_DOMAIN` are no longer read; `LogLevelInput`, `Logger.normalizeLevel` and `SignalContext.unguardedOpen()` are removed. The `JWT_SECRET` check is in `libs/util`, so it applies once a workspace takes the new one.
- **`libs/shared` with this release.** Its upload controls call `fetch.uploadFiles`, so take the new `libs/shared` together with this `akanjs`. A workspace that keeps its own copy adds `static readonly passesAnswer = true` to `AccountMiddleware`, or its SQLite lists are answered the slower way.
- **Route files are chains only.** A `page/` file whose default export is a function, with `pageConfig`, `head` or `Loading` beside it, loaded with a warning in 4.0.0 and now fails `akan build`. Write it as one `page()`, `layout()` or `rootLayout()` chain; the "Migrating `page/` to the route chain" recipe maps each export. `assertGuardOnChain` is removed, since a guard is a stage of the chain.
- **`@Try()` is gone,** with `MethodWrapDecorator`. Use a `try`/`catch` that logs and returns a sentinel. The storage adaptors in `libs/util` used it, so take the new `libs/util` together with this `akanjs`.
- **An endpoint with no `.exec()`.** A `query`, `mutation` or `message` without one, which already failed on every call, is now a type error and a warning at boot. A `pubsub` may leave it out.
- **A helper that builds endpoints.** One that hands `endpoint()` a builder typed as its own generic parameter takes `EndpointBuilder` there instead.

**Features**

- **Streaming answers.** `query(ByteStream, …)` or `mutation(ByteStream, …)` sends a `ReadableStream`, a `Blob`, `Bun.file(...)` or a `Response` as a file download. A slow reader stops the source, and a caller that leaves cancels it.
- **One upload call.** `fetch.uploadFiles(fileList, "<model>", parentId?, option?)`. `fetch.add<Model>Files` is deprecated and calls it.
- **Pubsub.** A handler gets `Ws` as its last argument without `.with(Ws)`, and a `pubsub` with nothing to do on subscribe needs no `.exec()`. A subscription takes `onJoined`, called once when the server first accepts it, which is when to read again what was published before that.
- **SQLite lists.** A slice's list is answered straight from its rows, at about half the CPU for 100 rows in our measurement. A page far down a list costs about a tenth, and a list's count is read again only after a write.
- **Postgres lists.** Where one index holds every field of the filter and the sort, a page is read through it: over 100,000 rows the first 20 cost 0.2 ms instead of 9.5. A count is read again only after a write there too.
- **Fewer client files.** `akan build` cuts the client code by the routes that load it. In a large app the heaviest page went from 525 files of its own code to 118, and from 1,148 KB to 855 KB.
- **Fonts.** `split: "auto"` in `.fonts([...])`, with the script's own subset as in `subsets: ["latin", "ks-x-1001"]`, makes a page fetch first the letters the app is likely to show, and the rest once one of them appears. A variable font declared with a range, as in `weight: "400 700"`, no longer carries other weights.
- **Cookies and language.** `setCookie(key, value, { maxAge })` keeps a cookie that many seconds, and `router.keepLang(lang)` keeps a language for the next start without moving the page. A web proxy puts headers and cookies on the page it lets through with `AkanResponse.next({ response: { headers } })`.
- **Phone updates.** A phone downloads an update's files four at a time, tries a failed file three times, and goes on from what it has after a failure. This reaches phones with the next store build.
- **Desktop updates.**
  - `akan publish-update --republish` rolls back the channel of any desktop OS from any computer that holds the key (`--platform`, `--arch`), reading the live release for its sequence and revocations.
  - `akan pack-update --platform macos|windows|linux` fails on a computer of another OS before it builds.
- **`.config({ ssr: "static" })`** sends a page as HTML alone, with no client JavaScript.
- **Page cache.** An analytics cookie no longer switches it off for a visitor, `AKAN_ROUTE_CACHE_SIGNED_IN=1` lets signed-in visitors read pages stored for anonymous ones, and it holds 1,000 entries within a byte limit instead of 100.
- **`AKAN_RSC_WORKER_IDLE_SECONDS`** stops a production server's idle RSC worker; the next page starts it again. Off by default.
- **`AKAN_IMAGE_CACHE_DIR`** keeps optimized images in a folder that replicas share and that outlives a deploy.
- **Query-plan check.** It reports a filter no index serves, with the `schema.index(...)` line to add, and runs in signal tests as one summary.
- **`akan preview`** clicks and types before it reports: `--click <selector>`, `--type '<selector>=<text>'`.
- **`bun check` in new workspaces.** An existing workspace turns it on with `"akan": { "typechecker": "bun" }` in its root `package.json`.
- **`ConstantRegistry.referencedBy(refName)`** lists the stored fields that point at a model.

**Fixes**

- An app update is confirmed by the page its visitor lands on. One whose first page cannot load is rolled back, and so is one whose first page redirects, within about half a second, to a page that cannot; both used to be confirmed. A failed request or a guard that refuses does not roll an update back.
- A phone app the system ended in the background opens on the screens it was left on, within six hours.
- What a desktop app's child processes and its carried server started now ends with the app: on Windows always, and on macOS and Linux also when the app is killed.
- A desktop update killed while it is put in place leaves an app that starts, on macOS and Linux.
- `updates.getState()` reports the app's build time as `sequence` while the app runs its own bundle, where it reported 0, so a fresh store install is no longer held behind a required sequence older than it.
- A desktop app drops a withdrawn release it had downloaded, instead of installing it as it quits.
- An app installed on Linux with `install.sh` keeps its menu entry, name and icon through an update, hides no other program's icon, and `uninstall.sh` closes an open copy first.
- A row written between a live list's first read and its first subscription reaches the open page. Every server that listens now hears each change of a model with a `.live()` slice, and keeps the last six minutes of them in at most 32 MB. With a custom `WebsocketAdaptor` that has no `followChanges`, opening such a list reads it twice.
- A list no longer blinks each time it is read again. `Load.Units`, `Data.CardList` and `Data.TableList` draw their loading state for a first load and for another page, filter, sort or limit; `isRefreshingOf<Model>` in a slice's state tells a re-read apart.
- `router.refresh()` waits for a navigation that is still loading, where it cancelled it, and then runs for the page it led to.
- A module or an app whose second letter is a digit or a capital, such as `s3File`, typechecks.
- A compressed streaming answer no longer holds its whole body in memory when its reader is slow.
- `akan start --kill` on a busy Windows computer no longer says the port is still held.
- A signal test and its set-up have thirty seconds instead of Bun's five, and `akan test` removes the temp folders its tests leave behind.
- `subset: false` on a variable font keeps its weights.
- `create-akan-workspace --libs true` works outside a git repository.
- SQLite on macOS 15 and older gathers planner statistics, so a filter reads through its declared index there too.
- The desktop shell builds with `cookie` 0.18.3, which fixes a moderate advisory.

**Upgrade.** `akan update`, then `akan verify`.

API-breaking: give every endpoint `guards` (`[Public]` to open one), set `JWT_SECRET` outside local, write `info` and `LogLevel` where `log` and `LogLevelInput` were, write each route file as one chain, replace `@Try()` with a `try`/`catch`, and drop calls to `Logger.normalizeLevel`, `SignalContext.unguardedOpen` and `assertGuardOnChain`.
