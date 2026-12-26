---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.2. A SQLite app backs itself up, a deploy leaves what somebody is writing, and large tables answer sooner. Phone and desktop apps get the most that is new. The number is a patch, and a few things need your hand: read **Upgrade notes** first.

**Upgrade notes**

Commit your work, then run `akan update`, `akan update-library util`, `akan update-library shared`, `akan agent install` and `akan verify <app>`. `akan update-library` is new: it merges the release into your copy of a library and keeps your edits, and a line both changed is listed as a conflict. The upgrade guide has every step: `/docs/intro/upgrade`, "From 4.0.1 To 4.0.2".

*By hand*

- **`.gitignore`.** Replace the line `**/akan.*.json` with `**/akan.app.json` and `**/akan.lib.json`, and commit `akan.baseline.json` and `akan.budget.json`. The old line hid both, so `akan lint` failed in a colleague's clone and in CI.
- **Packages nobody uses any more.** Once you have the new `libs/util`, run `bun remove firebase firebase-admin @aws-sdk/client-cloudfront`, leaving out each one your own code imports.
- **A Helm deployment.** Look for `ingress.enabled: false` in your values files. It had no effect before and now removes the Ingress.

*Check in your own code*

- **`X.default` of a CommonJS package.** `import X from "package"` means in a built app what it means in a test. Where a package marks itself `__esModule`, a build gave the whole `module.exports`, so a component could stop its page with React's error 130. Read `X` where your code reads `X.default`, and import another export by its name.
- **`firebase-admin` in your own code** calls `initializeApp` itself now.
- **A service method of your own named `change<Model>`** that takes other arguments no longer typechecks. Give it another name.
- **An address list or a guard that let a page's own calls through as `127.0.0.1`.** Such a call names the visitor now, or `null` for one who left before the server could read the address.
- **Paths into a `Map` with keys that people choose.** `votes.a.b` is the key `a.b` now. Values written before stay two levels deep, and the upgrade guide has the migration that moves them.
- **A phone or desktop app.** Its build leaves out what no page names, and what only that imports does not run. A file that needs a dayjs plugin or a global imports it itself. `akan start` still loads whole files on the phone, so open the app once from a build.
- **CSS for `a[href]` or `:any-link`** also meets the links of a CSR app in a browser.
- **Colors of your own for the dark theme.** With only `--destructive` or `--info` set, add its `-foreground`: the default text on them is dark now.
- **`Tab.Menus` in a scrolling box** need `className="flex-nowrap"` to stay in one row.
- **A test already named `*.ui.test.tsx`** is drawn in a page from now on.

*At the first start*

- **SQLite writes its search index anew,** beside the old one, so searches find every row meanwhile. The file needs room for a second index until then. Without it the server keeps the old one and logs how much is missing.
- **The index of a sort in mixed directions is built again,** about 0.8 seconds for 300,000 rows on SQLite, and beside the old one on Postgres.
- **A required field that nobody set stays empty in its row.** The next save of another field stored `""`, `0`, `false` or `-1` there. A filter such as `{ isHidden: false }` finds a row once the value was assigned, and `q.empty("isHidden")` finds the others.
- **A search by `relevance` that finds more than 20,000 rows on SQLite** ranks the newest 20,000, and the rest follow from the newest back.

**Saving**

- **`this.change<Model>(id, (doc) => doc.addStock(count))`** loads a document, changes it and saves it with no other write in between, so two requests at once both count.
- **`save({ refuseOverwrite: ["status"] })`** also refuses when a field the change only read has changed.
- **`{ batches: true }`** on `updateMany`, `removeMany` and their generated forms writes at most 1,000 rows at a time and lets other requests in between. An update of 134,201 rows held a SQLite server for 0.6 s at most, where it was 53.8 s.
- **A text too long for an index of Postgres** answers a 400 that names the field, where it was a 500. `akan verify` warns of such fields in an app that declares `cluster`.
- **A signed-out visitor's mutation** sent again under one `crypto.randomUUID()` as its `Idempotency-Key` runs once. The repeat gets 409 `base.error.alreadyDone`: look the order up instead of placing it again.
- **`process(Boolean, { concurrency: 5 })`** runs several jobs of a name at once on each server. A job no longer fails or runs twice because its machine slept.

**Reading**

At a million rows, unless another number is given:

| Query | Before | Now |
|---|---|---|
| "Not done" and other conditions that leave few rows, SQLite | 1,200 ms | 0.3 ms |
| The same on Postgres | 110 ms | 1.1 ms |
| A list by a condition without an index, Postgres | 100 ms | 1 ms |
| A text search listed by date, SQLite | 570 ms | 55 ms |
| A search by relevance for a common word, SQLite | 810 ms | 90 ms |
| A sort such as `{ pinned: -1, order: 1 }`, 300,000 rows, SQLite | 4.3 ms | 0.04 ms |
| An insight with a sum over an index that holds the field, 900,000 rows, SQLite | 1,231 ms | 128 ms |

- **Every counter of a live list follows its events,** such as "1 of 4 done", which stood still until the list was read again.
- **Days in a time zone.** `TimeZone.of("America/New_York").range("month", "2026-03")` answers the moments a month begins and ends there, and a `group` takes `timeZone` for its days.
- **`<Time>`** shows a moment in the visitor's time zone, without a hydration error.

**Backups and migrations**

- **A SQLite app backs itself up** with `AKAN_BACKUP_SCHEDULE="0 3 * * *"`, into the folder or bucket of `AKAN_BACKUP_TARGET`. It keeps the newest seven, or `AKAN_BACKUP_KEEP`. Name the key they are sealed for in `AKAN_BACKUP_RECIPIENT`, or set `AKAN_BACKUP_PLAINTEXT=1`; with neither, none is taken. A failure reaches `option.setErrorReporter`. Uploaded files are listed and checked, not copied.
- **`ops restore`** says which app, release and time a backup is from, refuses one of a newer release unless you add `--allow-newer`, says how much room it needs, and clears what an interrupted restore left.
- **`akan build` leaves the data beside a built app.** It deleted the database of a server started in `dist/apps/<app>`.
- **A changed stored field is named.** `akan verify` warns when a field was renamed, got another type or became required without a migration, `ops migrate check` counts the rows without a required value, and a built server says at its start which migrations are not applied.
- **A migration on Postgres** is about six times as fast, and a rollback names the rows added since.
- **`ops jobs`** lists the jobs that failed for good, runs one again or drops it.

**Pages**

- **A page open over a deploy no longer reloads over what somebody typed.** It shows a toast with a button instead. With nothing typed, or with what the server already took, it reloads by itself. `rootLayout().notices({ newVersion, lineLost })` changes these toasts.
- **A part whose file was lost with the line** shows its loading view and appears once the line is back. The page used to go with it. The error your own `import()` catches has the code `scriptNotLoaded`.
- **An app opened as CSR keeps its page** when reading it again fails, with what was typed and the scroll.
- **A page answers 503 with `Retry-After`** while its data is away, where it was 500.
- **A move inside an app reaches a screen reader and a keyboard:** the new page's title is said, and the focus goes to its heading. The links of a CSR app are links to the browser too, and its pages have the title their `.head()` names.
- **`PageCacheControl.invalidate({ tags, paths })`** drops pages from the page cache on every server. A page names its tags and its own time in `.config({ pageCache: { ttl, tags } })`.
- **Less to load.** A page leaves the texts of late parts to those parts, a closed `Agent.Chat` loads 34 KB less, and a release that changes one page lets a visitor keep more of the other pages' files.
- **The same commit builds the same files in any folder,** so a deploy that changes nothing reloads no open tab.

**Phone and desktop apps**

- **They start with less.** The build takes the parts a page names and the exports in use, not whole modules, and `Image` loads an uploaded picture at the size of its box: a photo of 12 megapixels behind a small avatar took 48 MB of memory.
- **A photo taken while Android had ended the app** comes back to a field with a `restoreKey`.
- **Crashes reach `setClientReport`,** from Android, iOS, macOS, Windows and Linux, at the next start.
- **An app people already installed is looked after.** `akan verify` warns when a change breaks an endpoint an older build calls (`akan.endpoint.old-build`), each call names its build, and `.with(CallerApp, { nullable: true })` hands it to an endpoint.
- **New plugins and hooks:** `print`, `calendar`, `contact-picker` and `store-review` with `useStoreReview`, barcodes with `akanjs/ui/Barcode`, `biometric` on macOS and Windows, and `geolocation` on Windows and Linux.
- **A push can show its sender's photo,** with `senderPhoto` under `native.ios.push` and `native.android.push`. Call `push.unregister()` when a person signs out.
- **`iap.purchase({ productId, replaces })`** moves a subscriber to another plan on Android.
- **Packages for stores and companies.** `akan build-desktop --package` makes a `.deb`, a `.pkg` or an `.msix`. Such an app is updated by its store or package manager, not by the `updates` plugin.
- **Mac apps open on macOS 15.4 and later,** where they needed macOS 26.
- **A desktop app with its own server** migrates the data on its user's computer with `native.desktop.server.migrate: true`, and takes the copy back when the update is rolled back.
- **Outside libraries for your own plugins.** `akan add-native-library` brings an Android library, a Swift package or an XCFramework, and `akan lock-native` pins every file of it in `native/native.lock.json`.
- **`native.android.targetSdk: 37`** tries Android 17's rules. The default stays 36.

**Components and texts**

- **The default colors can be read:** a contrast of 4.5 for text and 3 for the edge of a field, in both themes. `akan create-application` writes the new values, and an app that sets its own tokens keeps them.
- **An app adds a language of its own** in `lib/__locale/<lang>.json`, without touching the framework or a library. `akan locale-status` counts the texts each language has, and `akan export-locale` prints the ones it lacks.
- **Texts follow a number:** `{count, plural, one {# item} other {# items}}` and `{price, number}`.
- **Lists, pagers and tabs keep the reader's place,** and a list that could not be loaded says so and offers "Try again". A row's own buttons no longer open the row.
- **A long list stays quick.** Twenty more rows on a list of 2,000 cost 10 ms where they cost 145 ms.
- **The components use logical classes,** such as `ms-auto`. This is not yet support for right-to-left languages.

**`libs/util` and `libs/shared`**

- **In-app purchases are checked on the server.** `StorePurchaseApi` verifies a sale of the App Store or of Google Play. A later refund does not reach the server yet. The recipe _In-App Purchase_ sells in both stores.
- **One mailbox is one account,** however its capitals are typed. Two accounts a mailbox already has stay as they are, and `mailboxReport()` lists them.
- **`leave: { purgeAfterDays: 30 }`** empties and then deletes the row of a member who left. Read the docs first: a picture your app points at by an `ID` field or in a text is deleted with it.
- **Upload fields lose no file** when two are picked in a row, and say why an upload failed.
- **Fewer packages.** A new workspace installs 868 with both libraries where it installed 939, and 204 without. The script of `/signin` went from 324 to 260 KB.

**Running it**

- **`outsideCall("payment", fn)`** shows the calls to a provider in metrics and traces. Mail, texts, storage, push and the sign-in providers of the libraries are measured already.
- **`akan_queue_jobs` and `akan_queue_oldest_waiting_seconds`** tell how the queue is doing.
- **The Helm chart** also serves an app through the Gateway API, with `httpRoute`.
- **`context.getClientIp({ proxies })`** answers the caller's address by another list than `AKAN_TRUSTED_PROXIES`, for one guard.

**Agents**

- **`remotes` reach a server that speaks only the `2026-07-28` revision of MCP.**
- **A long `agentService.loop` run** is summarized from what it read, not from the first 400 characters of each result.
- **The chat takes a photo from a phone** and makes it smaller first. It refused a file over 4 MB.
- **`retries`** of `option.setLlm` says how often a busy provider is asked again.
- **`/undo` in `akan code`** takes back what the session did and leaves what you saved meanwhile. `/undo all` takes back both.

**Tools and tests**

- **`akan start`** no longer misses a save on macOS, names a module that came with a checkout, and leaves a running app alone when it is started a second time. The second start emptied the files of the first.
- **A global `akan` runs the CLI of the workspace,** so one install serves every workspace.
- **Tests that draw.** Name a file `*.ui.test.tsx` and draw a component with `mount()` of `akanjs/test/ui`, with your app's store and texts.
- **`akan build --check-budget`** also holds what a page opens by itself after its first load.
- **Four more reference pages:** `akanjs/document`, `akanjs/service`, `akanjs/store` and `akanjs/dictionary`.

API-breaking: read `X` where a default import of a CommonJS package read `X.default`, call `initializeApp` yourself where your own code imports `firebase-admin`, and give a service method of your own named `change<Model>` another name when it takes other arguments.

API-compatible: every other declaration that changed gained an optional parameter, option or member, or is new, so existing code keeps compiling. Names that only the framework itself uses are marked `@internal` and still there.
