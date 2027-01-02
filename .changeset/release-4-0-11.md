---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.11, a patch. Words typed early or during a save stay, a switch of language keeps the place on the page, and a live list shows an edit at once again where a field is the same for everybody.

**Upgrade notes**

Run `akan update`, `akan agent install` and `akan verify <app>`. Nothing in your code has to change. Servers of 4.0.10 and 4.0.11 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing in the native code changed, so installed phone apps take it as a web update.

If your app shows a `resolveField` with `.with(…)` in a live list, and its edits come seconds late since 4.0.9, say with `perReader` in which rows the value depends on who reads it (under "Lists"). On Postgres, a transaction of your own that writes rows which a `bulkWrite` writes too goes through them in the order of their ids.

**New, and off until you ask for it**

- **A date field can follow the clock of a place.** `Field.Date`, `Field.DateRange`, `DatePicker`, its `RangePicker` and `TimePicker`, and `RecentTime` take `timeZone`, as `Time` does: what they show and take, `min`, `max` and `disabledDate` are of that place, wherever the person sits. `TimeZone.of("Europe/Berlin").at("2027-03-28", "09:00")` names the moment of a time on a day there.
- **A wall or a kiosk takes a new version by itself**: `rootLayout().notices({ unattended: true })`. Its page reloads once every server answers with the new build, and waits while somebody uses it.
- **Photos picked together are sent one by one** with `fileUpload: "each"` on the upload mutation, three at a time. What arrived stays when the line drops, and the message names what to pick again. A `rateLimit` on that mutation counts every file.
- **A page that cannot wait says how soon its WebSocket counts as silent**: `fetch.ws.configure({ heartbeat: { everyMs: 10_000, silenceMs: 15_000 } })` notices a dead line within about 25 seconds instead of 70. It costs one question to the server every `everyMs` for each page on screen.

**Forms and dialogs**

- **What somebody types after pressing save is no longer lost.** An edit form closed with the answer, and those words were in neither the record nor a draft. They are the draft of that record now, and there again at its next edit. `draft={false}` keeps none.
- **A new form brought back from its draft is stored once.** Its first save had arrived though the form said that the server cannot be reached; after a closed tab, the draft made a second record.
- **The save button of an open form follows the page.** After a switch of language it kept the old text, and `onSubmit`, `submitOption`, `renderSubmit` and `onCancel` ran as they were when the form opened.
- **A second new form on one page asks a default function of its model again.** It kept the token or the number of the one before.
- **A date field keeps its limits by the visitor's clock on a page the server has drawn.** With a server in another time zone it could refuse the last day one may choose.
- A `<Select nullable>` takes an enum class for a value that may be `null`; TypeScript refused it.

**Before a page has come to life**

- **Korean or Japanese typed while a part of a page comes alive is no longer doubled**, as in `ㅎ한글` for 한글, and a `<textarea>` with a text in it no longer loses letters there.
- **What is done early reaches the page in turn, and as it was meant.** A switch pressed just before the save button was saved as it was before, a name typed right before it was missing, a slider or a date went back to an earlier value, and a field filled by a password manager could be saved empty.
- **A `Select`, `Dropdown`, `Popconfirm` or `Tooltip` opened just as its page comes alive is shown.** Its list could open out of sight.

**Lists**

- **`perReader` says in which rows a resolved field is the reader's own.** Since 4.0.9 a live list read its rows again, one to five seconds later, for a `resolveField` with `.with(…)`, also for a text that is the same for nearly everybody. With `resolveField(String, { perReader: (row) => … })`, or `perReader: false`, other rows show such a change at once.
- **A live list that is loaded further no longer lacks a row that came while the next ones were on their way.** It stood nowhere until the list was read again.
- **A live list left open no longer grows without end.** At its top, 500 new rows take it back to those its person had loaded; the older ones load again as they scroll down. `st.use.<model>List()` sees them go.
- **An insight with `accumulate: { $sum: 1, status: "active" }` counts the active rows.** The condition was dropped without a word.
- **One's own new row is counted once.** The count of a live list, and its number of pages, stayed one too high where the answer to a save came after the row's own live event.
- A live list that is read again on each change is told only that something changed, and no longer which row it was.
- `Data.TableList`, `Data.CardList` and `Data.Item` show an enum by the label of its dictionary, whatever the field is called. An export still writes the value.

**Languages**

- **A switch of language leaves the visitor where they are on the page.** `router.setLang`, `SelectLanguage` and `Link.Lang` took it to the top.
- **A first visitor gets the language of their script and region.** With `zhChs` and `zhCht`, everybody who reads Chinese was sent to the English pages, and an app listed with `pt-BR` started in the default language on a phone set to it. `hreflang` and the sitemap say `zh-Hans` and `zh-Hant`.
- `SelectLanguage` lists every language by its own name, and the counts of `Data.ListContainer`, `Data.Insight` and `Data.Dashboard` are written as in the page's language.
- `RecentTime` counts days right where the clocks change at midnight, as in Cairo.

**Lighter pages**

- **A page the server draws loads less JavaScript**: in the example app of this repository 4.6 KB less at the median, compressed, and 10 KB less where it holds a form. In one large app, whose pages open many parts after their start, a first screen loaded 12 small icon files more, 6 KB on 1,139.

**Who is signed in**

- **An open tab that shows nobody signed in follows a sign-in it was not told of**, and a page whose sign-in and sign-out are answered together shows who is signed in by then.

**Servers and data**

- **On Postgres, two `bulkWrite` calls that go through the same rows in another order wait for each other.** Postgres undid one of them, and inside `this.transaction()` its person got 503 `databaseConflict`.
- **A `unique` index that names `removedAt` is warned of at boot.** It refuses no duplicate; the warning names the one to declare, with `where: { removedAt: null }`.
- **A job that failed and is tried again is in the log**, one `warn` a minute for each `process`. Only its last failure was.
- **A record that is gone is no fault of the page.** Where `Load.*` shows the notice, the log has one `warn` line and `setErrorReporter` is not called. A read that ran out of time is still an error.
- Behind a Postgres pooler, a server start no longer fails over an index that is already built.

**Commands**

- `akan preview` finds the browser that `playwright install` left.
- `akan verify` no longer warns of an effect that only subscribes, or that sets up the page's socket.
- The rules for an agent name a secret field as it is declared, `field.secret(String)`.

API-compatible: new are options of existing calls and components, `TimeZone.at`, `WsHeartbeatOptions` and three names for the framework's own use. Nothing is removed or renamed, and existing code keeps compiling.
