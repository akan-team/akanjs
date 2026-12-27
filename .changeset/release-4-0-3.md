---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.3. What somebody started in your app goes on while the screen is off, other apps hand files and links to yours, and an app talks to the devices around it. Every app comes through an outage and a deploy better, and can keep one time zone. The number is a patch, and a few things need your hand: read **Upgrade notes** first.

**Upgrade notes**

Run `akan update` and `akan agent install` and commit. Then run `akan update-library util`, `akan update-library shared` and `akan verify <app>`, in this order: until both libraries are updated, `akan verify` fails on the type of a push token. The upgrade guide has every step: `/docs/intro/upgrade`, "From 4.0.2 To 4.0.3".

*Look at your data*

- **Dates in value objects.** A value built with its class, such as `new cnst.Span({ from })`, was stored without its dates: a required one as the last millisecond of 1969 (`-1`), an optional one empty. They are stored now, and the lost ones cannot be brought back. Look for them with `{ "span.from": dayjs(-1) }`. No filter looks into a list of objects, so read those rows. In a `Map` field the date is missing from the row, and the app shows the end of 1969 for it. A required date that a write leaves out is still stored as `-1`, the log now names the field, and a later version refuses the write.

*Change in your own code*

- **`fetch.add<Model>Files` is gone.** Write `fetch.uploadFiles(fileList, "<model>", parentId?)`. A form's upload action works as before.
- **An endpoint with no `.exec()`** stops the server at its start, where it was a warning. `akan verify` names it. A `pubsub` may go without one.
- **A type of your own that holds a `PushToken`** needs the provider `akan` and the platforms `macos`, `windows` and `linux`.
- **A global shortcut of one key.** `onShortcut` and `register` refuse `K` and `Shift+K`. Add `CmdOrCtrl`, `Cmd`, `Ctrl` or `Alt`, or take `F1` to `F20`.
- **A `Map` in a job's argument** arrived empty. The handler gets a real `Map` with its entries now: `counts.get("tea")`, not `counts["tea"]`.
- **A `catch` on `40P01` or `40001`** of Postgres takes `DatabaseUnavailableError.is(error, "databaseConflict")`, whose `cause` is the error of the driver. A `switch` over every `DatabaseUnavailableErrorCode` gains the case.
- **A removal by `q.ne(value)` on a list,** such as `removeMany({ tags: q.ne(tag) })`, is refused. It removed the rows with that value too, because a list never equals one. Write `q.not({ tags: q.has(tag) })`. `removeOne` and `purgeMany` go the same way. `q.eq(tag)` no longer finds a row that still holds a bare text where the model declares a list: ask with `q.has(tag)`.
- **A loader of `byArrayField`** takes one element, as it always matched: `load("poetry")`, not `load(["poetry"])`.
- **A write that gives a date field no date** fails with a 400 that names the place, such as `spans.2.from`. An update by query stored whatever it was given.
- **A required date in a new form** starts empty, and the form waits until it is chosen. It showed 12/31/1969 and saved that. Where no field shows the date it is still saved so, and `akan verify` and the browser's console name it: give it a default, show a field, or declare it `.optional()`.
- **A form over a `Map` of value objects.** A page gets such an object as it gets one in a plain field, and a service reads its dates as dates, not as numbers. A form that changed the `Map` writes it whole, so a `field.hidden` in its objects becomes `null`. Change such a `Map` in a service method.
- **A `field.secret` read from `latestPer`.** It answers the fields that `find` answers. Read the field with `find(query, { select: { token: true } })`.
- **A filter with a MongoDB operator,** such as `{ "span.from": { $gte: day } }`, fails and names the one to write, `q.gte(day)`. On such a path it found no row, without a word.
- **`router.getFullPath()`** answers `/en/docs/7`, where it was `/en//docs/7` in an app without a `basePath`. If you mended the value yourself, take that out.
- **The `-wal` file of a SQLite database** grows to about 50 MB, where it was 4 MB. Leave room for it, and never delete it.
- **Scrollbars in Firefox** are hidden as in Chrome and Safari. Where you show one with `::-webkit-scrollbar`, add `scrollbar-width: auto`.
- **A purchase module from the recipe of 4.0.2** hears of refunds once it has `hear`, `held`, `openSale`, `settle` and the field `saidAt` of the new recipe.

*While servers of 4.0.2 and 4.0.3 run side by side*

- They share one database and one Redis, each sees what the other wrote, and you can go back: the tables stay the same.
- A live page that is open on a 4.0.2 server can keep an old value where two writes overlap, as it could before. That ends with the last old server.
- On Postgres, an index over a key of a `Map` is built anew at the first start, and by each start of either version while both run.
- A load balancer of your own has to keep each visitor on one server this once. The chart's Ingress does it with a cookie.
- A job that 4.0.2 queued with a `Map` has lost its entries. Queue it again if it needs them.
- An endpoint with `cache` runs again once, and a 4.0.2 server may log `Cache read failed`.
- Release a desktop app with push, and call `st.do.sendFileInParts`, only once every server runs 4.0.3.

*Phone and desktop apps*

- What you name under `native` comes with the next store build or installer, not with a web update. An installed phone app that gains native code this way takes no web updates until it has that build.
- A phone app that lists `print` or `http` gains native code by this release alone. Send a new build to the stores: an installed app takes no web update made with 4.0.3 until it has that build.

**What we have not tried**

One real phone has run part of this release, an iPhone 13 mini: sound behind the lock screen, files in both directions, uploads in parts and shares. The rest ran in tests, on emulators, simulators and hosted machines, also pictures in a push, saving into a person's file and what is new for Safari and Chrome on a phone. Bluetooth, health data and NFC are previews that no real device has tried. Try what you use before you rely on it.

**Work that goes on with the screen off**

An app that names none of these is built as before. A release build prints what Apple and Google ask of one that does.

- **Sound** plays on behind the lock screen, with its title, picture and buttons: `native: { background: ["audio"] }`.
- **Downloads and uploads** go on after the app leaves the screen, wait up to seven days for a lost network and go on after a restart: `"transfers"`, with `akanjs/client/native/transfers`.
- **A recording** goes on when the phone is locked: `"recording"`, with `navigator.mediaDevices` as in a browser.
- **A track** writes down where its user goes, with the permission "while in use": `"location"`, with `track.start()`. The points are in a file of the app.
- **Places.** The phone wakes the app where its user comes to one of 20 places or leaves it: `"places"`, with `places.set()`. It needs the location at all times.
- **Work on a schedule:** `"schedule"`, for something every few hours or once a day. The phone picks the moment.
- **`background.ts`** beside `akan.config.ts` holds the handlers that run in a page without a window, for a silent push from `sendSilent()`, a transfer, a schedule, a track or a place.
- **`native.desktop.quitOnLastWindowClosed: false`** lets a desktop app go on after its last window was closed.

**From other apps, and on the icon**

- **Shares.** `native.incoming` puts the app into the share sheet of Android, the iPhone and the Mac, and `useIncoming()` lists what arrived for the person who was signed in, for seven days. An installed web app takes text, links and files with `shareTarget()`, and the files never reach your server. On Android `incoming.setTargets()` shows the chats of your app above the apps.
- **Files** open with the app, a type of its own included, on phones and computers, and in Chrome and Edge for an installed web app: `native.incoming.documents`.
- **Saving into that file.** `akanjs/client/native/documents` has `save`, `recent` and `open` for a file opened with the app or picked with `filePicker.pickFiles({ keep: true })`, on phones and computers, and in Chrome and Edge on a computer. A save that fails leaves the file as it was and says why. The list of the last 100 goes when the person signs out.
- **A desktop app opens the page `native.incoming` names** for a file, as a phone does. It came up on its first page.
- **Shortcuts on the icon.** `native.shortcuts` and `shortcuts.set()` offer screens of the app on a long press or a right click, and `phrases` an entry in Siri.
- **A link to another app** opens once `openUrls` in `native` names its scheme. It was refused even then.
- **A deep link opens the page it names,** also when the page on the screen moves on by itself just then.

**Notifications**

- **Buttons in a push,** up to three, one with a typed reply. `notificationService.useAnswers()` takes the answer on your server while the app stays closed, once for each push. `localNotifications.schedule()` takes buttons too, and they open the app.
- **A picture in a push** shows on an iPhone, and in an Android app that is open. `push()` takes `image`, a `File` or `PrivFile` your server stores: a private one goes out under an address that needs no sign-in and ends with `expireAt`, or after a day. An iPhone app needs an App ID and a profile for `<appId>.notifications`.
- **`group` and `sound` in a push.** Pushes of one group stand together, and `native.sounds` lists the app's own sounds.
- **A reminder takes a picture and a sound** as well, and `localNotifications.isSupported()` tells what a system shows. A `cancel` right after a `schedule` always comes after it.
- **Pushes on macOS, Windows and Linux** come from your own server, with no key and no console to set up. Nothing arrives while the app is closed: the newest 20 wait for up to an hour. They show text, no picture.
- **On Windows** a click on a notification opens the app after it quit, a reminder shows while the app is closed, and a long text is cut to fit where Windows showed nothing.
- **A push with a long text** reaches an iPhone, cut to fit. Apple refused it whole.
- **Turning notifications on** works at a browser's first visit, where only a second press helped.

**The devices around it**

- **Bluetooth LE** on phones and desktops, with the same calls on each: `scanDevices` and `connectDevice` of `akanjs/client/native/bluetooth`, and `pickDevice` in Chrome and Edge. A preview.
- **A Bluetooth device in a pocket.** With `background: ["bluetooth"]`, `keepDevice()` of `akanjs/client/native/bluetooth-background` stays with a device on phones, and the `device` handler of `background.ts` gets its values. After the app was swiped away, an iPhone waits until it is opened. A preview.
- **Health data** on iPhone and Android 14: steps, heart rate, weight, sleep and workouts, only the types you list as `health` in `native`. It can write weight and workouts. A preview.
- **NFC tags** on phones and in Chrome on Android: `nfc.readTag()` and `nfc.writeTag()`. A preview.
- **The local network.** `native.localNetwork` asks for it, which Android 17 needs, and `discoverServices()` finds printers and servers by the type they announce, on phones and the Mac.
- **Serial ports.** The server that a desktop app or a kiosk carries talks to a scale or a card reader with `SerialPort` of `akanjs/server`.
- **Printing.** `print.open()` works on phones. `print.open({ file })` prints a PDF. `print.send({ file })` and `print.sendRaw()` print without a dialog on desktops, once the config allows it: `native: { desktop: { print: { sendFile: true, sendRaw: true } } }`.
- **Codes.** In iOS and macOS apps `akanjs/ui/Barcode` reads them with the system's own reader. `read()` finds a black code on a transparent ground, on the web too.
- **Guarded secrets.** `secureStorage.setLocked()` keeps one that `getLocked()` returns only after a face, a finger or the passcode, on phones and in a signed Mac app.
- **`http` works in an app,** and its calls do not depend on the other server's CORS rules. `documentPaths` in `native` opens the documents folder to `filesystem`.
- **A provisioning profile for a signed Mac app:** `native.desktop.provisioningProfile`.
- **A plugin of your own** can bring an iOS app extension, such as a keyboard.

**An outage and a deploy**

- **Without Postgres,** a job that has not begun waits until it is back. In a trial of 15 seconds, 63 of 119 were lost before and none now. One that runs as Postgres goes away fails, and runs again by its `attempts`.
- **On a slow line to Redis,** the client files a server shares no longer hold up its other callers, and files Redis let go of come back within minutes.
- **Without Redis,** the answer to a call with an `Idempotency-Key` is kept once Redis is back. A full disk answers 503 where a waiting write got a 500.
- **The log says once** that Postgres is gone and once that it is back.
- **Servers of two versions give out each other's scripts and styles** from the deploy after this one on, so a balancer may hand each request to any of them. It takes one `JWT_SECRET` on every server. `AKAN_CLIENT_FILES_SHARED=false` turns it off.
- **A page that a deploy caught while it loaded** loads itself again, in the browser build too, where it stayed blank. No press on it did anything before. A link pressed just then opens its page. A button whose script cannot be fetched says why.
- **A deploy that adds an index** on SQLite leaves the server of the old version quick. With 100,000 rows its lists went from 2 ms to seconds until it was started again.
- **After `akan db-import` or a large migration** lists, counts and searches are quick from the first request. With a million rows, 20 of one owner took up to 0.7 seconds until the database had counted its tables again.
- **A deploy that adds a field** leaves `memory()` values and queued jobs readable, and a cached answer of the old shape is asked for anew.
- **A built server that cannot start** for a setting says why in one line and ends, behind a gateway too, where it was started again and again.
- **Any `PORT` up to 65535** works behind the gateway. Above 55535 every replica ended.

**Dates**

- **One time zone for an app:** `i18n: { timeZone: "Asia/Seoul" }`. The server and every browser write the same date, so one in a client component is no hydration error. `cron` and `AKAN_BACKUP_SCHEDULE` follow it too. The image `akan build` describes is on Asia/Seoul without it, so look at your cron jobs before you set another.
- **A date in a dictionary text,** in an app with a time zone: `"Due {at, date, short}"`.

**Reading and writing**

- **A server on SQLite no longer stands still while its log is copied.** One write in every few hundred did it, and every other request waited. A thread of its own does it now: with 700 MB written to the same disk meanwhile, the server stood still for 284 to 427 ms, and now for 11 to 48. A server killed in the middle loses no stored write.
- **A list remembers its way.** One that can be read along its sort or through its filter no longer tries both each time. Of 20,000 rows, a first page whose matches lie far down took 3.9 ms and takes 1.4. `EXPLAIN QUERY PLAN` may show `SCAN walk` for it, which reads the few rows an index found.
- **On Postgres, a write that crosses another is sent again,** up to four times, where one of the two ended in a 500: a single write, a `create<Model>Many`, and a `bulkWrite` without `upsert`. Inside `this.transaction()` it fails with a 503 of the code `databaseConflict`, and nothing is stored.
- **A save keeps what another write brought** into a value object, a list or a `Map` of them where it changed nothing there itself, also in a row from before a field was declared. A row that holds a list where the model now declares one `Date` can be saved again.
- **A filter that compares a list with one value** is named in the log and by `akan verify`, with the condition to write: `{ tags: q.has("old") }`. Its answer stays as it was, and a later version refuses it.
- **A field that becomes a list,** as from `String` to `[String]`, works over the rows written before with no migration: one stored value counts as the list of it, and the next save writes the list. One such row made every filter of the field fail on SQLite. The table SQLite keeps beside an index on a list takes in the rows it left out, in the background after the first start: 13 seconds for a million rows, and up to 3 to 5 minutes where every row holds one bare text.
- **A model with a secret field** is read about as fast as one without: one document of 58 fields took 90 µs and takes 35.
- **A filter that asks for one of no values,** `{ id: q.oneOf([]) }`, is answered without the database, and a message to a room nobody is in costs a server that runs alone almost nothing.
- **A long run of reads on SQLite** no longer holds an open transaction up, with every write behind it.
- **A text search beside another condition** on SQLite takes 5 to 25 ms where it took seconds: 2.5 s among 300 ids in a table of 24,000 rows.
- **Two writes of one row at the same moment** no longer lose a value where each fills in another empty field, and a live list ends at what is stored.
- **Postgres sorts a text in a `Map` or at a place in a list** as it sorts a field, and as SQLite does. An index over a list and a text field takes every write.
- **On macOS 15,** an update by a `Map` key that holds a quote, a backslash or a line break is written.
- **`u.pull()` below an optional object** no longer makes that object where there is none.
- **An account that signs in and out often** no longer gets slower at it.
- **A SQLite server loads less** at its start: most of the Postgres code waits in files of its own.

**Pages**

- **`transition` may have a value per width,** so a page slides in on a phone and is switched in place on a wide window. `previousPageStays` says how long the page before stays while the next one is drawn.
- **`movedFrom()` of `akanjs/fetch`** tells a page or a layout which route a move came from.
- **A page with `rscPatchHeadSafe: true`** keeps what is on it when one move draws it alone and the next draws it whole, and its layouts are asked for less often, also where a head holds a script or a style.
- **In Firefox,** a page the back button brings back works on, a form the browser filled in again reaches `onChange`, which can so be called right after a reload, and the console names an error.
- **In the browser build,** a link to a section opens at that section and keeps the address's query, and printing gives the whole page.
- **On an iPhone, in the browser build,** a tap on a field low on the page leaves the page in place, where half of the screen turned black. Date and time fields fit their place, and an empty one shows its words.
- **In Chrome on Android,** the back button closes the open sheet, dialog, drawer or menu, where it left the page. In the browser build a composer stays above the keys, a pull down over an open sheet reloads nothing, and the bottom bar stays above the gesture bar.
- **The page behind an open `Sider`** stays where it is, and the arrow of a `Select` with a `label` stands in the middle of its box.
- **In Safari,** `setCookie()` works on a plain `http:` page such as `localhost`, and Tab stays inside an open dialog.
- **The theme of `System.ThemeToggle`** is kept for a year, in Safari for seven days. It was gone once the browser closed. A language picked with `System.SelectLanguage` outlives the seven days.
- **In an app, the visitor's last press wins.** A page opened while a back, a slide, a redirect or a change of server is on its way opens and stays. It could be lost, be replaced, or stand aside and leave the screen blank.
- **In an app, a back always lands,** after a second at most where its animation fails, and in 150 ms from a page with `fade`. A page left behind redirects nobody, and `router.replace` keeps the page ahead.
- **A page that writes its own address with `shallow`** no longer calls off a move that is under way, and a navigation guard that waits for an answer remembers where the visitor wanted to go.
- **On pages the server draws,** a back from a page that has not come yet leaves the redirect or the refresh of the page on screen going, and `router.push()` right after `router.back()` opens its page.
- **A refresh and a retry** ask the server again, where they could wait for a request that got no answer.
- **A tab open for days** no longer keeps something for every page it showed.

**`libs/util` and `libs/shared`**

- **Refunds, renewals and lapsed subscriptions** of the App Store and Google Play reach your server with `StoreNotificationApi`.
- **A large file goes up in parts of 8 MB** with `st.do.sendFileInParts()`, so a broken line repeats one part. A file may be 2 GB and take 24 hours, and `upload: { maxFileBytes, keyHours }` changes both.
- **`useStoreReview`** asks in the Microsoft Store too.
- **`PdfViewer`, `Lottie`, the image cropper and pictures in `Markdown`** load a file from local storage in a native app.

**Tools**

- **`akan verify` typechecks with `bun check` first,** in about a second. What it refuses and `tsc` lets pass is a warning. `"akan": { "typechecker": "tsc" }` in the root `package.json` keeps `tsc` alone, and `"bun"` takes `bun check` alone, as new workspaces do.
- **It warns of a `save()` that can replace what another request has just written,** and gives the call to write instead. `akan quality scan` lists them all.
- **It says what is wrong in a tsconfig and where,** such as a `baseUrl` that TypeScript 7 removed, and warns of a `bullmq` or `postgres` newer than Akan.js works with.
- **An import is read however it is written.** A comment in its list, two on one line or `export * as` could leave a class or a component out of a page.
- **Native builds** say that the system, the SDK or the JDK is wrong before the web build.
- **`akan preview` ends everything it started,** also a process of the app that ignores Ctrl+C.
- **`akan start-desktop`, `start-android` and their builds** first name all that the computer lacks, with the command that installs it. `akan start-desktop` ends when the window is closed.

API-breaking: write `fetch.uploadFiles(fileList, "<model>", parentId?, option?)` for `fetch.add<Model>Files`, give every `query`, `mutation` and `message` an `.exec()`, add the new provider and platforms to a type of your own that holds a `PushToken`, give a global shortcut a modifier, give a date field a date, select a `field.secret` that you read from `latestPer`, give a `byArrayField` loader one element, write `q.not({ tags: q.has(value) })` in a removal, and catch `databaseConflict` where you caught `40P01` or `40001`.

API-compatible: every other declaration that changed gained an optional parameter, option or member, or is new, so existing code keeps compiling.
