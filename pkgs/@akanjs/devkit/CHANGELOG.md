# @akanjs/devkit

## 4.0.11

### Patch Changes

- 30effd7: Akan.js 4.0.11, a patch. Words typed early or during a save stay, a switch of language keeps the place on the page, and a live list shows an edit at once again where a field is the same for everybody.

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
- Updated dependencies [30effd7]
  - akanjs@4.0.11
  - @akanjs/language@4.0.11

## 4.0.10

### Patch Changes

- b4e4181: Akan.js 4.0.10, a patch. An open form no longer hands one person's words to the next, a save on a bad line makes one record, and a page in an app shows its place from its first frame.

  **Upgrade notes**

  Run `akan update`, `akan agent install` and `akan verify <app>`. Servers of 4.0.9 and 4.0.10 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing in the native code of an installed app changed, so installed phone apps take it as a web update.

  Two things a test of your app may notice: uploads go by `XMLHttpRequest`, no longer by `fetch`, and the ends of `Pagination` and `Data.RefPicker` are `[aria-disabled="true"]`, no longer `:disabled`. If your app signs somebody out with a plain `resetAuth()` where a session ended by itself, its open forms are emptied now. Write `resetAuth({ sessionEnded: true })` there: the forms and the drafts stay for the same person coming back. A page that counted on its form going away after a save with `onSubmit="reset"` leaves `onSubmit` out.

  **Forms, when the person who is signed in changes**
  - **An open form goes back to what it opened with once its person has left the page**, by a sign-in in this tab or another, or by a sign-out. What had been typed stayed in the form, and the next one could save it under their own name. A dialog somebody opened closes, a form that the page brings stays on screen, and what the page brings for the next person wins.
  - **Nothing is emptied when a visitor signs in**, when a session is renewed, gains a role or ends by itself and the same person comes back. A visitor whose token carries an id of its own counts as a person: an app that wants to keep their words reads the form before `setAuth` and sets it again right after.
  - **From the sign-in on, a form that a visitor began is the signed-in person's, and so is its draft**: offered to them on the next open, also after a reload, and cleared with their other drafts as they sign out.
  - **A token that holds the records `user` and `admin` names both people**, as one with `self` and `me` does.
  - State that an app keeps in its stores beside the forms is still its own to clear on `akan:auth`.

  **Forms and dialogs**
  - **A dialog opens when somebody presses for it, and no longer by itself after a form page.** Left for the list, a page with `Load.Edit` had that list open its own `Model.New` or `Model.Edit` dialog, with nothing pressed.
  - **In an app, a form page comes back with its own form and what was typed in it**, from under another form page, a detail page or a list of the same model. It came back empty, or with the words of the other form. A form that was closed stays closed, and a record saved on a page over its form is read again.
  - **An edit page reached from the detail page of its record opens its form**, where it could stay empty. Where a page has a form of its own and a dialog of the same model, the page's form shows.
  - **`onSubmit="reset"` opens the form of a page again.** With `type="form"` the form was gone after the save, and the page stayed empty until somebody left it. Now a new form is there at once with the values the page gave it, and the next save makes a record of its own; a record is there as it was saved. The save button keeps the focus, and words typed during a slow save stay. A dialog closes as before.
  - **In an app, a detail page keeps its own record under the pages over it.** Going on from a `Load.View` page to another record of the same model, or to a new form, made the page below take that record over or go blank. It stayed so after going back, and its buttons changed the other record.

  **Before a page has come to life**
  - **A form with `action={fn}` that is sent early is answered.** React kept such a press itself, and now and then it was lost: no request, no message, as if the sign-in button had not been pressed.

  **On a line that drops**
  - **A new form saved again after its answer was lost makes one record.** The record was often stored while the form said that the server cannot be reached, and every further press stored it once more; Chrome sends a request again by itself there, so one press could store several. It holds for a signed-in person's `create<Model>InForm` and `submit<Model>`; a form edited in between is saved as a new one.
  - **A page whose first load was cut in the middle gets the rest as the line comes back.** Its menu stood there and worked, while the list below kept its loading placeholder until a reload.
  - **An upload on a silent line ends, and the form is usable again.** A file field went on loading and Save stayed disabled for good. An upload ends now once nothing of the page's uploads has gone out for a minute; a slow one goes on for as long as it takes. A page sends files by `XMLHttpRequest` for that, so an app that wraps `fetch`, or replaces it in its tests, no longer sees its uploads there.
  - **A live page notices within about 70 seconds that its connection is silent**, where it took up to three minutes, and connects anew only if the server answers.
  - **A stylesheet that failed is asked for again.** The page stayed plain text until a reload.

  **Pages in an app**
  - **A page shows its place from its first frame.** A list scrolled half way down, left with Back and opened again by its link, was drawn at its top for a moment and then jumped to where it was left. A page opened at a `#section` did the same.
  - **A list whose rows come late is where it was left, too**, opened again by its link, or gone back to from five or more pages on. It stood at its top: the place was set once, before the rows were there. It is waited for, up to four seconds, unless the person scrolls, presses or types first.
  - **A chat goes back to being short once its reader is back at its end.** Whoever had loaded older messages once, in a live list inside `<InfiniteScroll reverse>`, kept every message from then on; after 5,000 of them the page held 5,160 rows, and now 30.

  **Lists**
  - **A page of a list fills again after its last row was removed.** It stood empty, as if there were no more, while others waited behind it. An emptied last page gives way to the page before it; its pager had named no page, or was gone. A page number that the route gives stays.
  - **The count of a live list no longer falls too low** while many rows come and go.
  - **A live list makes the read it still owes.** A new row stayed missing when your own refresh cut that read off and then failed.
  - **Your own change of a page's last row brings the row that belongs there**, in a live list whose order its `.live()` does not name.
  - **A live list is told the id alone of a row that leaves it.** It was sent the whole row as it had just been saved, which it had no use for.
  - **A read refused while its page is being left no longer counts as an uncaught error** in an app's error reports.

  **A page left open over a deploy**
  - **A page of an older build offers a refresh when the server no longer has what it calls.** It said "That did not work. Please try again.", which no number of tries mends. It never reloads by itself, so what is typed stays until the person refreshes.

  **By keyboard, by ear and with large text**
  - **The keyboard stays where it was after an action.** Removing a row, reaching the last page of a list or pressing "Edit" in a dialog threw the focus back to the top of the page.
  - **Enter in a `Select` that searches picks the first match.** It picked nothing, and the words were gone.
  - **A screen reader hears what a search, a filter, another page or a removal left behind**, and a refused button no longer ends with "Processing...".
  - **In high contrast, the focus and what is chosen are seen**, and with text at 200 % the buttons of a dialog keep their words.

  **An assistant in your app**
  - **The card that asks before a tool runs shows all of what it will send.** A long value ran out of it on one line.
  - **The chat notices a line that goes silent without closing**, as when a phone changes networks. It kept its turn running until the person pressed Stop; after about 45 seconds without a sign of the server it says now that the server cannot be reached.
  - **A value that is no id is refused as the assistant fills a form**, such as a customer's name in an `ID` field. It was told that it had worked, and only the save was refused.
  - **A `confirm` of a tool that gives no words asks the plain question**. It ran the tool without asking; only `false` does that.
  - **Of two chats that show one session, the one somebody answered in keeps the focus.**
  - **A message that waits behind a running answer is sent when its writer signs in.** It went out between two conversations, and the model was asked nothing.

  **Data and files**
  - **On Postgres behind PgBouncer, a server gives the lock of an index back** also where the connection that holds it is busy for some seconds, and an index that is built counts as built whatever happens to that connection. The next server that wanted an index of that table waited half a minute.
  - **A small picture in a form is ready after about 0.3 s**, not three.

  **Packages and commands**
  - **An iPhone app with a widget, a Live Activity, a share sheet entry or pictures in its pushes can be uploaded to App Store Connect.** The upload was refused with 90362 and 90502.
  - **`akan agent install --check` takes the `AGENTS.md` of a repository that has another name**, such as a fork.

  API-compatible: the `base` dictionary gains the keys `listFound` and `pageOf`, and classes that the framework alone uses have gained members. Nothing is removed or renamed, and existing code keeps compiling.
- Updated dependencies [b4e4181]
  - akanjs@4.0.10
  - @akanjs/language@4.0.10

## 4.0.9

### Patch Changes

- 3c5191e: Akan.js 4.0.9, a patch. A list stays right as people go between pages, in an app and in a browser. `akan start` takes in what a colleague pushed, and leaves a server that already runs alone. A server on a machine of your own says what stopped its start, and its pages stream through nginx. Unread badges and the place of somebody who reads back hold in a busy chat, and the in-page assistant writes a long answer without stopping the page.

  **Upgrade notes**

  Run `akan update`, `akan agent install` and `akan verify <app>`. Servers of 4.0.8 and 4.0.9 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing native changed, so installed phone apps take it as a web update.

  **Lists and pages**
  - **In an app, two pages that draw the same list with other arguments no longer show each other's rows.** A page left behind keeps its rows, its page numbers and its count, with what was saved or removed meanwhile, and shows them from the first frame on the way back, while the list is read again. A page drawn again behind the one in front no longer empties the list in front or stops its live updates.
  - **A page left behind reads its list again once somebody else is signed in**, also where both pages show the same list. A new nickname or role is the same person and empties no list.
  - **`Load.Units` follows its route when only the page, the limit or the sort of `init` changes.** A list that keeps them in the address, as in `/orders?page=2&sort=amountDown`, went on showing the rows of the first address after a press on a page number or a header, and after Back. What a reader turned to by the list's own pager still stays when the route comes again with the same `init`.
  - **Chosen rows go with their query.** An order chosen under one search stayed in `<model>Selection` behind the next one, so an action on the chosen rows reached rows no longer on screen. In an app that keeps the page behind, they are ticked again on the way back to it.
  - **`Load.Pagination` follows a filter chosen while the page's rows are read again.** It stayed on the page number and the count the route had answered.
  - **A row that left a live list is no longer chosen.** After a colleague removed one of three ticked rows, the list said "3 chosen" over two ticks, and the action on them was refused as a whole.
  - **An `Image` without a file keeps the shape of its box.** `width={160} height={90}` became a square once it had loaded, so a list where some have no picture jumped while it was read.
  - **A page reloaded or left while it was starting hands nothing on to the next one.** Safari and an iOS or Mac app go on evaluating the modules of a page they leave, and the next page took what those kept for its own: `router.replace()` then did nothing until the next load, and a sheet it closes stayed open.
  - **An element that is added or taken away no longer makes Safari and an iOS or Mac app restyle everything beside it.** With the `divide-*` and `space-*` classes this took about 50 ms on a page of 4,000 elements.
  - **An app page may stay mounted as it goes from one of its addresses to the next**, as from one chat room to another, with `remount: false` in its `.config()` beside `transition: "none"`. State then outlives the move: give a `key` to what belongs to one address alone, such as typed text. Without the option nothing changes.
  - **A page with `cache: true` that is opened at another address shows that address's list.** Where it slides in, it kept the rows of the address before.
  - **A value that is refused names the field it was in**, both as it is sent and as it is answered: `Invalid Int value: 1.5 in "data.lines.amount"`. A missing argument of a call is named as well.
  - **Smaller ones:** `Select` takes the setter of a `useState` as it is, the menu of `Data.ListContainer` says that it exports the page it shows, and `Model.ViewEditModal` has a name for a screen reader without a `renderTitle` too.
  - **While you develop, the console says which dates a spread copy of a record lost**, and the way that keeps them: `new cnst.User().set(user).set({ name })`.

  **Many people at once**
  - **A live list keeps what is the reader's own.** A `resolveField` that takes `Self`, such as the unread count of a room, was worked out for nobody as a write was pushed, so each new message set every member's badge to 0. The list keeps the value it has, shows the rest at once and reads its rows again shortly after. With 50 people on such a list and one message a second, that is about 23 requests a second where there were none.
  - **On Postgres, an update of many rows by one filter waits in line for another over the same rows.** Two at once held a row each and waited for the other's until Postgres ended one: in a chat room of fifty, messages were refused.
  - **Somebody who reads older messages keeps their place** in `<InfiniteScroll reverse>` while new ones come, and when the line comes back after messages were missed.

  **When the person who is signed in changes**
  - **A page on its way as the account changes is drawn for whoever is signed in by then.** It is asked for again, in an app and in a browser, for a page, a layout and a read handed to `Load.View`, `Load.Edit` or `Load.Stream`. What was asked for before is not drawn.
  - **A list, an opened record, a save and a count follow as well.** An answer that comes after somebody else signed in changes no store, and `Load.Units` on the page in front reads its rows again for the new person. What was chosen before goes with those rows.
  - **Open tabs hear of an account that a server's redirect changed**, as after a sign-in at an outside provider, and so does a tab that was still loading. For this a sign-out counts up a cookie, `akan.sign-outs.<app>`, which holds a number and lasts until the browser is closed. Where a server renews the same person's session, no tab is read again; since 4.0.8 one was, for a user beside an admin.
  - **In an app, a page that signs somebody in or out as it runs, and reads on after that, runs a second time** where another person was signed in. Its sign-in is not sent again, its other writes are. With a plain `fetch()` in place of a mutation it runs three times at most, and the console names it.
  - **`Agent.Chat` keeps nothing of one person for the next**: a message half written, attached files and the history behind `↑` go at a sign-out, and a waiting message is not sent. After a session that ended by itself they stay until somebody else signs in.
  - **An action of your own store** that writes what it fetched with `this.set` goes on as before: listen to `akan:auth` where it matters.

  **Data**
  - **A transaction that throws stores nothing.** Where writes went side by side in `this.transaction(…)` and one was refused, some of the others were stored all the same. Such a write is now refused with `transactionUndone`, a save nobody awaited included. Store the record of a failure in the `catch` around the transaction.
  - **On SQLite, a text search right after an import no longer stops the server.** It did where the server had started while the table held a few rows: with 26,000 rows one search took over a minute, and nothing else was answered meanwhile. It takes about 50 ms now.
  - **`remove<Model>Many(ids)`** removes what was chosen in a list, all or none, with each document's hooks and cascade. A service that already has a method of that name keeps it, and no longer typechecks: rename it.
  - **`load<Model>Many(ids)` fails with the error of the read.** It answered a list of `Error` objects.
  - **Many saves asked at once in one Postgres transaction** go out a hundred at a time: 5,000 took 8 to 10 s and take 0.6 s.
  - **An endpoint with `cache` that an agent's tool calls inside a transaction runs uncached.** Its answer was kept for every caller, also when the transaction was undone.
  - **An agent's turn that fails inside a transaction is billed**, and jobs, crons, intervals and timeouts run outside the transaction that queued or registered them.

  **An assistant in your app**
  - **A long answer no longer stops the page.** The chat drew the whole answer again for each piece that arrived: an answer of 64 KB that came at once held the page for 10.7 seconds, and holds it for 0.13 now. A conversation of 200 turns stays as quick as a new one.
  - **The chat says why an action was refused**, in the dictionary's sentence and the page's language, and the model reads the same. Both got the bare key. A chat component of yours that reads `toolResults[].error` or a message's `error` to tell failures apart reads `code` and `errorCode` instead.
  - **An answer the model declined, or that a content filter ended, says so.** On a chat-completions host the first read as "The model gave no answer".
  - **The chat asks for approval only of an action that can run**: a tool's `guard` is asked before the card too.
  - **`navigate` waits for a form whose code is still on its way.** In a built app the model's next turn had none of the form's actions.
  - **A chat that lost its line says so in the page's language.** It showed the browser's own "Load failed", and a page reloaded in the middle of an answer kept those words in the conversation.
  - **An approval asks in the page's language**, and a chat with `reference` sources takes the focus as it opens: typing right after it wrote nothing.
  - **An assistant that lists through `/mcp` or `agentService.loop` is told how many rows it gets**: 20 when `limit` is left out, 500 at most. In a shop of 5,000 orders it took the first 20 for all of them.
  - **A page prompt or an MCP App whose record is gone says so**: the call is refused with "No screen exists for these arguments." An assistant told the person that they may not see it. A failure that the app's own component draws, and not an `error` given on the page, is refused in the same words.

  **A site that strangers visit**
  - **The page cache answers a visitor's second page too.** Two small cookies that every page writes, `path` and `siteurl`, counted as signs of a known visitor, so only the first page of a visit came from the cache.
  - **A page that reads a cookie or a header of its visitor late**, in a client component behind `use()` or a `Suspense`, is never kept in the page cache.
  - **A file in `public/.well-known/` is served**, such as a security contact file or a payment provider's domain proof.
  - **A link preview may read an uploaded picture.** The default `robots.txt` now opens the app's uploaded files, documents too, to a service that obeys it. To keep them closed, put a `robots.txt` of your own in `public/`.
  - **`Link.Lang` and `Link.Close` work by keyboard**, and a screen reader names them as buttons.
  - **`<Time format="LL" />`** and the other long formats of dayjs write the date as the page's language does.

  **`akan start` and the other commands**
  - **A package that a `git pull` brought is taken in.** The dev server names `bun install` in the terminal and on the page a browser shows, and starts again on its own once the package is there.
  - **An edited `st.tool` reaches the in-page assistant at once.** It read the former `.desc()` and arguments until the page was reloaded.
  - **Migrations that the database has not been through are named at the start**, with the `akan migrate <app> apply` command that runs them. After a pull that renamed a field, the older rows showed it empty, and what was typed in was written over when the migration ran later.
  - **An `akanjs` older than the one `package.json` asks for is named by every command.** `akan verify` answered `verify ok` on the old version. Where none is installed, the commands that run or check an app stop at once and name `bun install`.
  - **A second `akan start` of an app that already runs leaves the first one alone**, on any port. On another port it went ahead and emptied the files of the running server. It now ends with exit code 4 and names the address the app runs at.
  - **A port held by a dev server of another checkout** is answered with the advice to take another one, by `AKAN_DEV_PORT`. The advice was `--kill`, which stops the server a colleague or a coding agent works on.
  - **A browser shows why the first build failed**, and reloads on its own once a save mends it. The box "Build failed: backend" goes away once the backend runs again. After a switch to a branch without a module, the page names the `akan sync` that mends it.
  - **Commands that edit a module's files may run at the same time.** Of several fields a coding agent added to one module side by side, only some stayed in the files.
  - **`akan verify` warns when a stored enum loses or renames a value** and the change carries no migration. Without a name in a clean checkout, such as a CI job, it says that it checked nothing.
  - **`akan create-module` ends with who may read the new module**: anybody, signed in or not, until you change its guards.
  - **`akan sync` and `akan build` ask no package registry** in a folder nothing is installed in. With a slow registry a sync stood still for ten seconds.

  **A server on a machine of your own**
  - **A page with a slow part shows its shell at once behind nginx too.** nginx keeps a compressed answer back until it is whole. A document or a navigation sent while it is drawn now carries `X-Accel-Buffering: no`, except where its `Cache-Control` lets a shared cache keep it. An nginx with `proxy_ignore_headers Cache-Control` stores such a page again once it ignores `X-Accel-Buffering` too.
  - **A server that cannot reach its Redis or its Postgres ends with one line**: the address it tried, the setting to check and what came back, without a password. A server with several replicas goes on trying, as before.
  - **A server that may not make its SQLite folder says who may**: the user it runs as, the folder that stopped it and the command that makes the one it was asked for. For uploads whose folder was missing, 4.0.8 could name `/var/lib` or `/` in such a command: do not run that line.
  - **`akan db-import` to a mode whose drivers are missing** names the whole command that installs them.
  - **The docs have settings for nginx, Caddy and systemd**, and what a backup of such a server needs.

  API-breaking: a service with a `remove<Model>Many` method of its own no longer typechecks. Give that method another name; it runs as before until then.

  API-compatible: every other changed declaration only gains something optional: `remount` of a page's config, a second kind of argument for `Select`'s `onChange`, `cutBy` on `LlmTurnAnswer`, the words `cutAnswer` and `askText` of an assistant's session, `own` on a live event and `refusal` of a page prompt. Classes that the framework alone uses have gained members. Existing code keeps compiling, apart from the method named above.
- Updated dependencies [3c5191e]
  - akanjs@4.0.9
  - @akanjs/language@4.0.9

## 4.0.8

### Patch Changes

- cf66c8b: Akan.js 4.0.8, a small patch. The scaffold commands refuse what would not run, and what they write passes `akan verify`. A refused save names its field, and a refused list names its row. An app built for `local` shows who is signed in. A native app's page can call its server without a CORS preflight, where the server allows it.

  **Upgrade notes**

  Run `akan update`, `akan agent install` and `akan verify <app>`. Nothing in your code has to change, with one rare exception: an `onError` whose own second parameter is not an object no longer typechecks and is wrapped, `(key) => notify(key)`. `libs/util` and `libs/shared` are those of 4.0.7: `akan update` calls them older, and the commands it names for them change only the version noted in their `package.json`. Servers of 4.0.7 and 4.0.8 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing native changed, so installed phone apps take it as a web update.

  **Scaffolds and `akan verify`**
  - **A field that has the name of a document's own method is refused** by `akan add-field` and `akan add-enum-field`. A stored model with a field called `set`, `save`, `refresh`, `isModified`, `toJSON` or `toObject` passed every check, and then most reads and saves answered 500 with "Attempted to assign to readonly property". For such a model written by hand, the server now warns when it starts, and the read that fails names the model and the field. `constructor`, `prototype`, `id`, `createdAt`, `updatedAt` and `removedAt` are refused too.
  - **`akan add-field` takes a model by its light name**, as in `--type LightUser`, which is how the docs write a relation. It warns where the relation is not `--optional`: once the document it points at is removed, every list that holds it answers 404.
  - **`akan add-field` and `akan add-enum-field` say why a module cannot take the field:** that the name is a scalar, a service module or a model of a library, or that no such module exists. They said only that a source file was not found.
  - **It refuses what no model can hold:** `Binary`, `ImageResult`, a `Map` without the type of its values, a default for `Int` too large to be exact, and a type that points back at its own model. For the last it says how to hold the id instead.
  - **The `add-slice` workflow writes the slice's texts too**, so the module passes `akan verify` right away. Where the document's Filter already has a query of that name, the slice reads it.
  - **The `add-mutation` workflow marks the ownership check** for a mutation guarded by `Every` as well, as it did for `User`. Any signed-in account passes both. It refuses names that come down to `constructor()`, `toString()` or `then()`.
  - **A scaffold command that refuses or fails ends with exit code 1.** It printed the error and ended with 0, so a script went on.
  - **A module called `page`, `ui`, `webkit`, `srvkit` or `common`** passes `akan verify`. The rules for the folders of that name took `lib/page/` for one.
  - **A name in `publicEnv` that reaches no browser is named** by `akan start` and `akan build`. A browser build carries the variables called `AKAN_PUBLIC_…` and no other.
  - **`create-akan-workspace` with libraries, and `akan install-library`, finish on a computer without git.** Both stopped at the first library and left a workspace without `apps` and `libs`.

  **Pages**
  - **A save or removal that the server refuses says the same beside its button as in the message on top.** In the dialogs of `Model.New`, `Model.Edit` and `Model.Remove`, a value that is taken read "{field} is already in use.", and a guard's refusal was shown in the English of the server's log. `onError` of a `Button` and of a generated write takes the values of the text as a second argument.
  - **A build for `local` that runs with `bun main.js` shows who is signed in.** Its server named the session cookies in one way and the page looked for them in another. Safari keeps no such cookie on `http://localhost`: use another browser there, or HTTPS.
  - **A navigation guard that is taken away before it has answered** no longer takes the visitor off the page they went to since. One that never answers no longer holds up the guarded moves of later pages. While a guard is there, a link pressed in the moment a browser's back is made again is no longer lost. In an app, a page with `transition: "none"` that calls `router.back()` by itself, just as the visitor goes back from it, no longer takes the page under it away too.
  - **Tab stays in an open dialog after the row it was on is removed.** Once the last row of a list in a `Modal`, `BottomSheet` or drawer was removed by the keyboard, the next Tab went to the page under it.
  - **A row of a `DraggableList` can be dragged while the list changes**, as when another person adds a row. Letting go threw, and the new order was lost.
  - **The draft of a form keeps what somebody typed.** An older draft on offer above the form was replaced as soon as someone typed, and a file uploaded just before could remove it. It now stays until somebody takes or drops it, and what is typed beside it is kept with it. Saving or clearing a form leaves the draft that another tab wrote for the same form. A text that was cleared and saved is no longer offered as a draft the next time.
  - **A form that is not ready tells the in-page agent which fields hold it back.** `submit<Model>` named a field only where a date was missing.
  - **A live list that stays open keeps its `count`, its order and its last page.** The `count` stood still when a row of another page left the list, and one's own new row was counted twice when it belonged on another page. A new row could be put at the end of a page though the server holds others before it, and the answer to one's own change could put an old value back over what somebody wrote after it. Loading more rows while others wrote skipped rows. A page that rows left is still not filled up until the next read ([#1894](https://github.com/akan-team/akanjs/issues/1894)).
  - **A page that shows a loading spinner no longer brings an icon set along.** `Loading.Spin` and the waiting mark of a `Table` took their icon from `react-icons`, whose icons a build keeps in one file for all pages that share them. In one application this took 7.5 KB off each page that loads a list.
  - **A list that a page brings along knows that more rows follow** when it was asked for with `limit: 0` or with more than the 500 rows one answer holds. Its `hasMoreOf<Model>` was `false`, so an infinite scroll stopped there.

  **Sign-in**
  - **Live updates come back with the next page after a session ended in an open tab.** Where only the server renews a session, through `option.setSessionRefresh`, a tab left open past the token's end drew its next page for the person again, but its lists and notifications stood still until the page was loaded anew.

  **Background jobs**
  - **SQLite: a job whose server was killed on its last attempt reaches `onFailed` in time.** It was told as failed only when a server had a free worker, so on a queue that is never idle it never was. Redis did this already.
  - **SQLite: a job starts at once with a `concurrency` of 2 or more.** One queued in the very step in which a second worker found nothing left started up to 2 seconds late.
  - **Redis: a job that rejects without a reason fails like any other.** It stayed running until its lease was over and then ended as `jobStalled`. On both queues `onFailed` gets an error for it.

  **Native apps**
  - **`setCrossSite({ enclosedCalls: true })` spares a native app's page the CORS preflight of each new URL.** With 50 ms per round trip, a read with a new argument took 109 to 115 ms and takes 54 to 57 ms, in WebKit and Chromium. It is off by default, and a server that does not set it answers as before.
    - Such a page then sends a `GET` or a `POST` to an address of its own, `/api/_akan/call/GET/room/1` for `/api/room/1`, with the headers and body inside. The server opens it before the endpoint, so guards, rate limits and logs see the call itself.
    - Turn it on only where nothing in front of the server goes by an endpoint's path. A proxy's `location /api/admin`, a CDN's limit on a sign-in path and a firewall's rule do not see a call that is asked for there.
  - **A built page connects to its server while its scripts still load.** In WebKit this saves the first call the time a connection takes.

  **Server**
  - **A list refused with `base.error.relationNotFound` says which row it is refused for**: `heldBy` in the refusal's `details`, and a line in the server's log.
  - **`Image` shrinks pictures of the app's own storage with less memory** where many are asked for at once, as in a gallery of new photos. A picture is in memory whole only while it is shrunk or among the next two. One whose storage brings nothing for the `fetchTimeoutMs` of `images` (7 seconds) is left to the browser, which asks for the file itself.
  - **A page that opens a live list on a busy model is answered as fast as on a quiet one.** A server keeps the last 4,096 changes of each model to tell whether the rows a page has read are still current.
  - **A live room asked for with a very long argument counts as more than one room** in `liveRoomLimit`: one for each 65,536 characters of its subscribe. A list of 2,000 ids still fits in one. Leaving a room takes the same short time however many others the websocket is in.
  - **A websocket may have 15,360 rooms a minute looked at again for changes of its sign-in.** One that takes more is closed with code 1013, and the page's client connects again and returns to its rooms. An ordinary page never comes near.
  - **The log names a websocket route the server lacks once.** A page of an older or newer build repeated its line with every frame.

  API-compatible: `onError` gains an optional second argument, `setCrossSite` and `ReturnResolver.resolveReturn` one more optional setting each, `DraftState.pending` one more optional field, `LiveRoomReads` one more optional method, `WsClient` one more method, and `ServerLimits` and `CrossSiteGuard`, which the framework alone uses, new static methods. Existing code keeps compiling, apart from the callback named above.
- Updated dependencies [cf66c8b]
  - akanjs@4.0.8
  - @akanjs/language@4.0.8

## 4.0.7

### Patch Changes

- 0c3db99: Akan.js 4.0.7, a small patch. On SQLite, a list by a value that few rows have, and one over an index whose condition names several values, are read by their index. On macOS, a running server goes on finding every row when a newer release adds an index to its file.

  **Upgrade notes**

  Run `akan update`, `akan agent install` and `akan verify <app>`. Nothing in your code has to change. `libs/util` and `libs/shared` are those of 4.0.6: `akan update` calls them older, and the commands it names for them change only the version noted in their `package.json`. Servers of 4.0.6 and 4.0.7 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing native changed, so installed phone apps take it as a web update.

  **SQLite**
  - **A list by a value that few rows have, none, or most of them, is read the shorter way.** SQLite knows only how many rows a value has on average. With `schema.index({ removedAt: 1, status: 1 })`, a page of the rows that wait went through the whole table when hardly any did, and a page of the rows of one busy account sorted all of them. Both ways are now tried a little further each time until one of them ends. The newest 20 of 200,000 rows by a value that 20 of them have took 137 ms and take 0.06 ms, and the update of the newest match gains the same. A list that was read the shorter way already takes about 0.03 ms longer. An index that ends in the field of the sort, as `{ removedAt: 1, status: 1, createdAt: -1 }`, is still the best for such a list.
  - **A table with an index that is not among the declared ones** is read as before. That is one made by hand, or one that a release before 4.0.1 built over a list field: `akan migrate <app> prune-indexes` drops the latter.
  - **A filter finds an index whose condition says the same with a list of values.** One declared with `{ where: { status: q.oneOf(["open", "ringing"]) } }` was never read, not even for `q.oneOf(["open", "ringing"])`, and one with `{ where: { status: "open" } }` was not read for `q.oneOf(["open"])`. The same held for `q.ne()` and `q.notOneOf()`. The newest 20 of 200,000 rows took about 100 ms and take less than 0.5 ms, and a count the same. Three kinds of index gain nothing by this: one that holds more than two fifths of the rows, one that begins with a field the filter does not name or asks to be empty, other than `removedAt`, and one beside other indexes that narrow the same filter by more fields.
  - **An index over a list field whose condition was written `{ tags: q.eq("x") }`** hid rows, on Postgres too. No list is one value, so the index holds none, and it answered a filter for the lists that have the value, `{ tags: "x" }`. The same went for `{ tags: null }` and `{ tags: q.eq(null) }`. Such an index is now left aside.
  - **On macOS, a running server finds every row** when a newer release beside it adds an index with a condition on one value (`where: { status: "failed" }`) to the same file. Once such a server had asked for that value, it found no row for any other one, in lists, in counts and for updates, until it was started again. The SQLite that macOS brings does this; the one Bun 1.5 brings on Linux does not.

  **Postgres**
  - **`latestPer` gives a row once** when its filter names a value twice. `latestPer({ room: q.oneOf(["a", "b", "a"]) }, { by: "room" })` gave the newest row of room `a` two times where an index holds each room's rows by date.

  **UI**
  - **`RecentTime` counts seconds and minutes over midnight too** with `relative="auto"`, `relative="always"` or a function. At 00:02 a time three minutes earlier read "yesterday" or "1 day ago", since it was of another day. From an hour on, the label names the day as before. The default wording was right.

  API-compatible: an adaptor of your own may say which conditions of indexes hold many rows by the new optional `crowdedOf`, and the plans it may give have one more optional method, `definitionsOf`. The compiler of filters, which an app does not construct, takes such conditions beside the schema. Existing code keeps compiling.
- Updated dependencies [0c3db99]
  - akanjs@4.0.7
  - @akanjs/language@4.0.7

## 4.0.6

### Patch Changes

- 68fe8df: Akan.js 4.0.6, a small patch. A form opens on the date its button names, and a value made for each record, such as a code, no longer repeats in the next form. On SQLite, a queue that was worked off is counted fast again, and an update of the newest match reads one row.

  **Upgrade notes**

  Run `akan update`, `akan agent install` and `akan verify <app>`. `libs/util` and `libs/shared` are those of 4.0.5: `akan update` calls them older, and the commands it names for them change only the version noted in their `package.json`. Servers of 4.0.5 and 4.0.6 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing native changed, so installed phone apps take it as a web update.

  Two things to look at in your own forms, since a date named by a button was dropped until now and arrives from now on:
  - **The present time in a seed.** `partial={{ at: dayjs() }}` gives every press the moment the page was drawn. The present time belongs in the field's `default` function.
  - **A day given as text** is midnight in UTC: `"2026-03-15"` is 14 March in New York.

  **Forms**
  - **`partial={{ day }}` opens the form on that day.** A date named in `partial` of `Model.New` and `Model.NewWrapper`, or in `edit` of `Load.Edit` and `Model.EditModal`, was dropped, and the form showed the model's own default or the one `init<Model>` gave. The date is that form's alone: the blank form after a save does not have it. A draft begun on it takes the date the next button names, unless the person changed it. A whole record still names no dates. In a client component a copy without its `createdAt` and `updatedAt` does, so leave out the dates you do not want there.
  - **A `default` function runs for every new form.** In three places the next form still repeated what it gave, so two records made in one tab could share a code or a moment: after a page opened by `Load.Edit`, or a button of `Model.NewWrapper` with `setDefault`, had been saved; after an updater wrote a field of `default<Model>`, as in `this.set((state) => { state.defaultVisit.title = "…" })`; and inside an embedded value given in part, as in `init<Model>({ default: { stay: { room } } })`. What you name stays, and a model you hand over whole stays whole, with what its functions gave as you made it.

  **SQLite**
  - **A queue that was worked off is counted fast again.** An index with a condition, as `{ where: q.empty("sentAt") }`, holds the rows that still wait. When the server had last counted it while nearly every row waited, SQLite went on taking it for as large as the table and read the whole table for a count or an insight of the few rows left: 122 ms among 400,000 rows, for 20 that waited. The server now looks once a minute whether such an index has emptied, and the same count takes 0.1 ms. This is for tables that held 10,000 rows or more when they were last counted. When more than about a seventh of the table waits again at once, a count can take longer than before, for a minute at most: up to 620 ms instead of 143 with all 400,000 waiting again.
  - **An index whose condition always holds** keeps no table from being counted. With one such as `where: { createdAt: q.ne(null) }`, the server's own count, by which SQLite chooses the index of a read, ended with `no query solution` since 4.0.1. No read failed, but the table was never counted: on 200,000 rows whose indexes do not begin with `removedAt`, the newest 20 open rows of one owner took 51 ms and take 0.07 ms.
  - **An update of the newest match** (`updateOne`) finds the row by its id alone. It also read every row that an index gave for the filter: with `{ removedAt: 1, room: 1, createdAt: -1 }`, one update in a room of 100,000 rows took 50 ms and takes 0.14 ms.
  - **In a field of any kind** (`Any`), a filter for an object is no longer answered by an index whose condition names the text that spells it. The rows that hold the object were missing from the answer.

  **Postgres**
  - **Apps that share one database**, each in a schema of its own, can start for the first time together. Text search needs an extension that belongs to the whole database. Of two apps that made it at the same moment, one did not start, and said that its role may not create the extension.

  **Pages**
  - **In an app, a press is not lost** in the moment a redirect takes the page on screen away. If the handler of a `Link`, a `router.push` or a `router.back()` also wrote the page's own address, as `router.replace("/list?tab=new", { shallow: true })` does, the page left came back in place of the page pressed.
  - **In an app, a back that meets another move in the same moment leads to the right page.** A link pressed, a redirect, `setServerOrigin`, an address written with `shallow` or a second back while a page slides away could take the place of the wrong page, or leave the screen blank. With a navigation guard that answers later, a press that calls `router.push` and then `router.replace` ends as it does without one.
  - **In an app, a page with other letters in its address loses no press.** Where a page's name is written in Korean, Japanese or with an accent, as `/공지`, a press made while the next page loaded, or a filter opened with `shallow`, could be dropped, or the way back lost after a reload. The browser writes such an address in another way than the app does, and the two were taken for two pages.
  - **The server's own notices can be read on a phone**: the gateway's pages, such as "The server is busy", and the page of a refused OAuth request. They were drawn 980 pixels wide and shrunk.

  **CLI**
  - **`akan verify` no longer blames an older library** for a type error in code you wrote there yourself. It named `akan update-library` beside every type error of a library of an earlier release. Where it cannot tell whose code it is, it now says so.

  API-compatible: `NewOption` has one more optional field, `seedDates`, and `DraftState` one more, `drafted`. A search engine of your own may have one more method, `prepare`. Existing code keeps compiling.
- Updated dependencies [68fe8df]
  - akanjs@4.0.6
  - @akanjs/language@4.0.6

## 4.0.5

### Patch Changes

- 53d80be: Akan.js 4.0.5, a small patch. Live lists and rooms come back by themselves after a token was renewed or a server failed for a moment. On SQLite, lists that ask for an empty field read fewer rows. Pages a server draws load less JavaScript. Nothing in your code has to change.

  **Upgrade notes**

  Run `akan update`, `akan agent install` and `akan verify <app>`. `libs/util` and `libs/shared` are those of 4.0.4: `akan update` calls them older, and the commands it names for them change only the version noted in their `package.json`. Servers of 4.0.4 and 4.0.5 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing native changed, so installed phone apps take it as a web update.

  What you may notice:
  - **The function of a live slice can run more than once for one subscribe,** as its guards do. Let it read and decide, and write nothing.
  - **A workaround can go,** if your app had one: `connect({ fresh: true })` after a renewed token, or a timer that joins a room again after a server error.

  **Live lists and rooms**
  - **A room refused for an ended session is asked for again** once `setJwt` brings a renewed token on an open socket, and the page gets what it missed. An app that holds its token in memory, such as a native app, could wake after the token had ended, and its lists then stayed still until the socket next dropped. The same holds for a session in a cookie that another tab renews. An app that calls `setJwt` at every refusal asks again after a pause that grows from a second to a minute.
  - **A room refused with a 5xx is asked for again** after 1, 2, 4 and up to 60 seconds, until the server accepts it. A guard or a query that threw, for example while the database was away for a second, left the list as it was until the socket next dropped. One refused with a 4xx is still not asked for again by itself.
  - **A live room is looked at again by its query too,** not by its guards alone, when an open socket presents another token or an app calls `WsCredentialRevocation.recheckRooms`. The server runs the slice's guards and its `.with()` arguments and, where those differ or `recheckRooms` asked for it, the slice's function. A room whose query is another by now is joined anew by its page, which reads the list again. A query that holds the current time is another one each time it is built. One look may take ten seconds: a room not judged by then is closed and joined anew, while the regular check of a socket keeps it.

  **SQLite**
  - **A filter that asks for a value and for an empty field,** as `q.all({ room: id }, q.empty("parent"))`, no longer reads every row without a `parent` to find the few of that room, where both fields have an index. SQLite keeps one average for all values of a field and cannot tell that most rows are empty there. The server now looks first how many rows have the value. A count, a sum or a list of every match is read by the index of the value where they are 500 at most, a page where they are 200 at most. A page in order of `createdAt` or `updatedAt` is read that way for a larger value too, where the index gives that order and the filter asks nothing else of that time. Everything else is read as before, and there is nothing to declare.

  **Pages**
  - **Every page a server draws loads 4.3 to 6.5 kB less JavaScript,** compressed: a page no longer loads a second copy of some of the framework's own files, nor the code that only a server or the app shell runs.
  - **In a client-rendered app, a visitor whose session has ended** is sent to the sign-in page again where a `router.refresh()` came while a page was being opened. The page said that it failed, and stayed there.
  - **The notice "This page could not be loaded"** and its button come in the page's language.

  **Deploys**
  - **A server looks for a file of the other version** in names of the shared cache that it read after the request. While two versions run side by side it read them at most once a second, so a page of the new version could get a 404 for its scripts in its first second, and loaded again or stayed without them. A server of 4.0.4 still does, so this holds from the deploy after this one on.
  - **The gateway's pages,** such as "The server is busy", come in English or Korean, by the address, the language the visitor chose or the browser's `Accept-Language`. What an MCP App shows in place of a screen comes in the language of the AI client.

  API-compatible: the socket, its options, the auth frames, `recheckSocket` and `DocumentDatabaseOwner` have more optional fields, and `SqliteDatabase` one more method, so existing code keeps compiling.
- Updated dependencies [53d80be]
  - akanjs@4.0.5
  - @akanjs/language@4.0.5

## 4.0.4

### Patch Changes

- 76f396f: Akan.js 4.0.4, a small patch. A form that starts at today's date gets it right, also in a tab left open overnight. Styles that one selector in the code had cost an app come back, and a window opened right after a reload vanishes less often. New is `useNow()`, which gives a component the time to draw by. Nothing in your code has to change.

  **Upgrade notes**

  Run `akan update`, `akan agent install` and `akan verify <app>`. `libs/util` and `libs/shared` are those of 4.0.3: `akan update` calls them older, and the commands it names for them change only the version noted in their `package.json`. Servers of 4.0.3 and 4.0.4 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing native changed, so installed phone apps take it as a web update.

  What you may notice:
  - **A `default` function runs again** for `new<Model>()`, `reset<Model>()` and the blank form after a save, and for a date in `Model.New` and `Load.Edit`. `Model.getDefault()` returns arrays, objects and function results of its own on each call.
  - **`bun lint` and `akan verify` may warn** of a store whose first state reads the clock (`no-clock-in-store-state`). Nothing fails by it. `summary.store.ts` in `libs/shared` draws four such warnings, which a later version mends.
  - **Styles that were missing** come back, where the code holds a selector such as `[hidden][data-id="room:1"]`: look over an app that seemed to lose its `md:` or `dark:` styles.

  For those who tried a release candidate: those up to rc.7 read a filter with an empty field another way on SQLite, faster for most such lists and slower for some; 4.0.4 reads it as 4.0.3 does, and a database they counted opens as any other.

  **Forms**
  - **A new form asks a `default` function again:** `new<Model>()`, `reset<Model>()` and the blank form after `create<Model>InForm()` and `update<Model>InForm()`, also for one inside an embedded value. There `default: () => dayjs()` or a random id was worked out once, as the page loaded, so today's form could show yesterday's date and two records made in one tab could carry the same id. `Model.New` and `Load.Edit` did so already for every field but a date, and now do for a date too. A default the app gave, with `init<Model>(…, { default })` or `setDefault`, stays as given.

  **Styles**
  - **A selector of two attributes in code,** such as `document.querySelector('[hidden][data-id="room:1"]')`, no longer costs an app its `md:`, `hover:`, `dark:` and `print:` rules. The scan for class names took it for a property of Tailwind's, and everything after the rule made of it dropped out of that stylesheet, in dev and in a build: those rules, and the colors, fonts and animations of the theme. They come back with the update.

  **Pages that change early, and parts that come late**
  - **A page that changes before all of it has come to life,** as after a reload on a busy machine, has a part drawn twice (React's error #418) in fewer cases. A window opened by an early press, or what an app put into a host by `Portal`, could vanish. A late part that reads `usePageLocation()` starts with the query the server drew it with, and then follows a shallow move made meanwhile. The frame's own element for windows comes to life before the page that fills it. `Portal` waits for the part its host stands in, and finds a host that appears up to about five seconds after it.
  - **`lazy(…, { suspense: true })`** keeps the server's HTML of a part, and what a visitor typed into it, until its code has taken over. The `loading` content came up for a moment as the code arrived. Beside `useNow` a part that is still not there after five seconds shows its loading content, because the right time counts more by then.

  **The time to draw by**
  - **`useNow()` of `akanjs/webkit`** answers the time to draw by, for a calendar that marks today, opening hours or a countdown. The server draws a page at one moment and the browser takes it over at another, perhaps after midnight or out of a cache. `useNow` answers the moment the page was drawn at on the server and while the browser takes over, and the browser's own clock right after that. It changes again when a new day begins, `useNow({ every: 60_000 })` on every minute. It settles the moment, not the time zone: set `i18n.timeZone`, or see the notes beside the hook.
  - **In development,** the log of `akan start` names `useNow`, `<Time>` and `i18n.timeZone` under a hydration error whose two texts are times.

  **The linter**
  - **`no-clock-in-store-state`** warns of a store whose first state reads the clock or a random value, such as `from: dayjs().subtract(7, "day")`. A server makes that state once, so every visitor saw the time the server was started. Write `null` as the first value and read the clock in an action, an effect or the component that shows it.

  **Left**
  - After a page opened with values of its own is saved, the next blank form still repeats what a `default` function gave.
  - React's error #418 still comes where `Portal` fills a part whose code takes longer than about five seconds, and where an app calls React's own createPortal into a part that comes late: use `Portal` there, or draw once the element's `ref` is called. What `Portal` puts into a late part can appear up to a second after it.

  API-compatible: every declaration that changed gained an optional field, or is new, so existing code keeps compiling.
- Updated dependencies [76f396f]
  - akanjs@4.0.4
  - @akanjs/language@4.0.4

## 4.0.3

### Patch Changes

- ffbae4e: Akan.js 4.0.3. What somebody started in your app goes on while the screen is off, other apps hand files and links to yours, and an app talks to the devices around it. Every app comes through an outage and a deploy better, and can keep one time zone. The number is a patch, and a few things need your hand: read **Upgrade notes** first.

  **Upgrade notes**

  Run `akan update` and `akan agent install` and commit. Then run `akan update-library util`, `akan update-library shared` and `akan verify <app>`, in this order: until both libraries are updated, `akan verify` fails on the type of a push token. The upgrade guide has every step: `/docs/intro/upgrade`, "From 4.0.2 To 4.0.3".

  _Look at your data_
  - **Dates in value objects.** A value built with its class, such as `new cnst.Span({ from })`, was stored without its dates: a required one as the last millisecond of 1969 (`-1`), an optional one empty. They are stored now, and the lost ones cannot be brought back. Look for them with `{ "span.from": dayjs(-1) }`. No filter looks into a list of objects, so read those rows. In a `Map` field the date is missing from the row, and the app shows the end of 1969 for it. A required date that a write leaves out is still stored as `-1`, the log now names the field, and a later version refuses the write.

  _Change in your own code_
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

  _While servers of 4.0.2 and 4.0.3 run side by side_
  - They share one database and one Redis, each sees what the other wrote, and you can go back: the tables stay the same.
  - A live page that is open on a 4.0.2 server can keep an old value where two writes overlap, as it could before. That ends with the last old server.
  - On Postgres, an index over a key of a `Map` is built anew at the first start, and by each start of either version while both run.
  - A load balancer of your own has to keep each visitor on one server this once. The chart's Ingress does it with a cookie.
  - A job that 4.0.2 queued with a `Map` has lost its entries. Queue it again if it needs them.
  - An endpoint with `cache` runs again once, and a 4.0.2 server may log `Cache read failed`.
  - Release a desktop app with push, and call `st.do.sendFileInParts`, only once every server runs 4.0.3.

  _Phone and desktop apps_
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
- Updated dependencies [ffbae4e]
- Updated dependencies [ffbae4e]
  - @akanjs/language@4.0.3
  - akanjs@4.0.3

## 4.0.2

### Patch Changes

- e9f477a: Akan.js 4.0.2. A SQLite app backs itself up, a deploy leaves what somebody is writing, and large tables answer sooner. Phone and desktop apps get the most that is new. The number is a patch, and a few things need your hand: read **Upgrade notes** first.

  **Upgrade notes**

  Commit your work, then run `akan update`, `akan update-library util`, `akan update-library shared`, `akan agent install` and `akan verify <app>`. `akan update-library` is new: it merges the release into your copy of a library and keeps your edits, and a line both changed is listed as a conflict. The upgrade guide has every step: `/docs/intro/upgrade`, "From 4.0.1 To 4.0.2".

  _By hand_
  - **`.gitignore`.** Replace the line `**/akan.*.json` with `**/akan.app.json` and `**/akan.lib.json`, and commit `akan.baseline.json` and `akan.budget.json`. The old line hid both, so `akan lint` failed in a colleague's clone and in CI.
  - **Packages nobody uses any more.** Once you have the new `libs/util`, run `bun remove firebase firebase-admin @aws-sdk/client-cloudfront`, leaving out each one your own code imports.
  - **A Helm deployment.** Look for `ingress.enabled: false` in your values files. It had no effect before and now removes the Ingress.

  _Check in your own code_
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

  _At the first start_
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

  | Query                                                                          | Before   | Now     |
  | ------------------------------------------------------------------------------ | -------- | ------- |
  | "Not done" and other conditions that leave few rows, SQLite                    | 1,200 ms | 0.3 ms  |
  | The same on Postgres                                                           | 110 ms   | 1.1 ms  |
  | A list by a condition without an index, Postgres                               | 100 ms   | 1 ms    |
  | A text search listed by date, SQLite                                           | 570 ms   | 55 ms   |
  | A search by relevance for a common word, SQLite                                | 810 ms   | 90 ms   |
  | A sort such as `{ pinned: -1, order: 1 }`, 300,000 rows, SQLite                | 4.3 ms   | 0.04 ms |
  | An insight with a sum over an index that holds the field, 900,000 rows, SQLite | 1,231 ms | 128 ms  |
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
- Updated dependencies [e9f477a]
  - akanjs@4.0.2
  - @akanjs/language@4.0.2

## 4.0.1

### Patch Changes

- b9eba2b: Akan.js 4.0.1. Read **Upgrade notes** before you update a workspace that runs 4.0.0: the number is a patch, and the release still changes what an app does. It corrects places where something failed and nobody was told. Apps work in older browsers again, a form saves what its person changed, a server goes on after its database was away, a deploy cuts fewer requests, and pages and lists are faster.

  **Upgrade notes**

  Run `akan update`, take the new `libs/util` and `libs/shared`, then run `akan agent install` and `akan verify <app>`. The upgrade guide lists every change with what to write instead: `/docs/intro/upgrade`, "From 4.0.0 To 4.0.1".

  _Check in your own code_
  - **A save made from a value read before it,** such as points, stock, a list or a status that is checked. On Postgres (`cluster` mode) two requests at once can both read 100, and the later save undoes the earlier one, also inside `this.transaction()`. Code that `add-mutation` or the task sample of a new workspace made before, and code after the docs' earlier samples, saves like that. After the update write `save({ refuseOverwrite: true })`, which 4.0.0 does not have: the later save then throws 409 `base.error.changedMeanwhile`, and the transaction rolls back. On SQLite a transaction is enough, but outside one another request's write can now come between there too. `AKAN_TEST_INTERLEAVE=1 akan test <app>` shows that last kind in a test that makes two calls at once; on SQLite it cannot show the one inside a transaction.

  _Removed_
  - **Switches for older behaviour.** Give every endpoint `guards` (`[Public]` to open one) and set `JWT_SECRET` outside `local`: `AKAN_UNGUARDED_ENDPOINTS` and `AKAN_ALLOW_DERIVED_JWT_SECRET` are no longer read, and `SignalContext.unguardedOpen()` is gone. Write `AKAN_PUBLIC_SYNC_NAVIGATION` for `SYNC_DOMAIN`.
  - **The log level `log`.** Write `info`, and `LogLevel` for `LogLevelInput`. `Logger.normalizeLevel` is gone.
  - **Route files that export a function.** Write each as one `page()`, `layout()` or `rootLayout()` chain; `akan build` fails on any other, and names all of them in one run. Drop calls to `assertGuardOnChain`.
  - **`@Try()` and `MethodWrapDecorator`.** Catch the error in the method, log it and return `null`.
  - **Driver errors in a `catch`.** Ask `AkanError.is(error, "duplicateKey")` for `SQLITE_CONSTRAINT_UNIQUE` and `23505`, `DatabaseUnavailableError.is(error, "databaseLocked")` for `SQLITE_BUSY`, and the same with `"databaseUnreachable"` for `CONNECTION_CLOSED` and `ECONNREFUSED`. No type error shows an old check, so search your code for these words.
  - **`PostgresDatabase.getConnection().client`.** Use the connection's `execute` and `prepare`. Also `await` `SolidQueue.claimJob` and `SqliteDatabase.vacuum`, which answer a promise now.

  _Refused now_
  - **NaN, an infinity or an invalid date** in a write: 400 `base.error.invalidField`, where `null` was stored. Write `count ? total / count : 0`.
  - **A range from nothing.** `q.gt`, `q.gte`, `q.lt`, `q.lte` and `q.between` throw for `null`, `undefined` and NaN. Write `q.when(cursor != null, { score: q.gt(cursor) })`.
  - **A path through a list.** The filter `{ "parts.file": id }` found nothing, and the update `{ "tags.0": "new" }` stored nothing. Keep the values in a list field of their own and ask with `q.has()`, and write the whole field.
  - **An index `where` with a whole object.** Name its fields one by one.
  - **A list argument of over 10,000 items.** Give it its own `{ maxItems }`.
  - **A `Binary` argument that is not base64, and a missing `Upload`.** Of a data URL, send what follows the comma.
  - **A misspelled setting in `akan.config.ts`,** a font list the build cannot read, a hook in a component without `"use client"`, and an edited `env/env.server.type.ts`. Each message names the file and what to write. `AppConfig` and `LibConfig` come from `akanjs`.
  - **`akan create-*` over files that are there,** and a flag followed by `yes`, `no`, `on`, `off`, `1` or `0`: write `true` or `false`.

  _Works differently_
  - **`Modal` and `Dialog` with `open` and `onCancel`** stay until you pass `open={false}`. A working `Button` is `aria-disabled` and `aria-busy`, no longer `disabled`.
  - **`persist(...)`** is one value for every tab and is still there at the next visit. Clear what belongs to a person at sign-out, and use `session(...)` for a value of one tab.
  - **A `Map` in an argument** is a real `Map`: `byDay.get("mon")` for `byDay["mon"]`. An `[Any]` argument of a query arrives as sent: `items` for `items[0]`. `.param()` of a CSR page arrives decoded.
  - **`getDataList(prefix)`** answers full addresses, so a clean-up that deleted nothing until now will delete. Check which prefix it asks for.
  - **Dates and numbers.** `format("dddd")` follows the page's language on the server too; add `.locale("en")` where code compares the text. `isPhoneNumber` takes other countries' numbers and Korean landlines.
  - **Jobs.** On Redis, `attempts` counts every run, also one whose process was killed, so write `attempts: 2` for a job that should run again after a crash; `job.attemptsMade` is `1` during the first run. The `timeout` of a cron, an interval and a job is kept.
  - **A query with `retry`** gets 15 seconds a try. Declare a longer `timeout`, or name `retry.tryTimeout`, for a slower one. An outside service's refusal that nothing caught answers 502; what your code catches from `RestClient` is the same.
  - **`<Image width>`** is never offered wider than the screen. One that scrolls sideways names its `sizes`.
  - **A service method called `onServe`** runs whenever a server starts. Rename one of your own.
  - **`RestClient`** sends the headers it was made with to the server of its `baseUrl` only. Make a client for each host, or name the header in the call.
  - **Files in a chat.** A model on a private address gets only the addresses of stored files. Name other places in `option.setLlm({ fileOrigins: ["https://cdn.example.com"] })`; with an older copy of `libs/util`, your bucket too.
  - **`akan code "<prompt>"`** refuses more commands when nobody can answer, such as `bun install`, `git checkout main` or a script given on the line, and says why. The run goes on without them, so a CI job can end green with that step not done. Add `--no-ask-commands`, or a rule in `~/.akan/code/policy.jsonc`.
  - **Agent runs.** `rateLimit` counts the runs of each account apart. An adaptor of your own on `OpenaiDialect` hands its `host` to `requestBody`, `turnAnswer` and `consumeStream`.

  _As you deploy_
  - **Stop 4.0.0 while no queue job is running.** A job that its stop cuts off has failed for good. Waiting jobs are safe.
  - **Give a stop of 4.0.1 its time.** Requests and jobs under way get up to 15 seconds to finish, and an idle server takes about a second to stop. `docker stop` allows 10 seconds; `AKAN_SHUTDOWN_TIMEOUT_MS` and `AKAN_STOP_NOTICE_MS` change ours. Under systemd, set `KillMode=mixed`.
  - **A server with replicas refuses what its memory does not fit,** where requests used to wait: 503, or 429 for an address that holds too many, both with `Retry-After`. It takes 256 requests at once on 512 MB, 512 on 1 GB and 2,048 on 4 GB; `AKAN_MAX_OPEN_REQUESTS` sets another number. Name a proxy that adds to `x-forwarded-for` in `AKAN_TRUSTED_PROXIES`. Build your images again, and on Windows, with `main.ts` in production or under pm2 in fork mode set `BUN_CONFIG_MAX_HTTP_REQUESTS=65535`.
  - **Videos and large files that replicas send.** 16 people can watch at once on 512 MB and 64 on 1 GB, where 256 could. Serve them from your storage or a CDN, or set `AKAN_MAX_OPEN_REQUESTS` to eight times the viewers.
  - **`AKAN_MAX_WEBSOCKETS` and `AKAN_MAX_WEBSOCKETS_PER_IP`** now hold on a server of one process too.
  - **The first start builds some indexes once,** about a second for a million rows on SQLite. On SQLite it also writes the search index of a 4.0.0 database anew, behind a server that is ready after about three seconds: a search finds less until the log says `The search indexes written behind the start are whole`, which can take minutes where there is much text. So does a search on a server of 4.0.0 that still runs beside it; nothing else waits. If you take the update back before that, restart the server of 4.0.0, or its searches miss rows. Behind a pooler, a starting server needs five connections or more, or others wait meanwhile; the 20 of PgBouncer (`default_pool_size`) are enough. Once no server of 4.0.0 is left, run `akan migrate <app> prune-indexes`.
  - **Search on Postgres, in one case only:** while the app was still on 4.0.0, one version of it took away a model's only text fields and a later one gave it the same fields back. Run `DELETE FROM "_akan_meta" WHERE "key" LIKE 'search:ref:%'` once in the app's schema, and in each one if several apps share the database, then start a server again. Rows stay findable meanwhile, and SQLite needs nothing.
  - **Set no restriction without an end while a server of 4.0.0 still runs:** that server lifts it when the person signs in, and `restrictUser` without an end now lasts until an administrator lifts it, where it lasted a year ([upgrade page](https://akanjs.com/docs/intro/upgrade#from-4-0-0)).
  - **Whoever is both a member and an administrator signs in and out once after the deploy.** A sign-out that a server of 4.0.0 answered may have left the other sign-in in that browser for up to 30 days.
  - **`ops restore`** refuses in `cluster` mode without `--db`, and needs `AKAN_DATABASE_MODE` in a build with several database modes.
  - **The Helm chart in single mode** has a short outage at each deploy, since two pods no longer write one SQLite file. Run one `helm upgrade` with this chart before you uninstall a release, so that its data stays.
  - **What 4.0.0 stored.** `ProtobufCompressor` cannot read what it wrote for a type with a `Float`: clear that cache. New uploads to MinIO go under `<app>/backend/`. `copyData` needs `s3:GetObjectAcl` to keep a public file public.
  - **Clients made from `/openapi.json`** are generated anew.
  - **Phone and desktop apps** get the corrections in their shell with the next store build or installer. Bun's own crash report is then off on macOS and in the carried server. A Windows app still sends it, unless `BUN_ENABLE_CRASH_REPORTING=0` was set before it started.

  _`libs/util` and `libs/shared`_
  - **Take both together with this `akanjs`.** `akan update` leaves a workspace's copies as they are, and a copy of 4.0.0 fails the typecheck at `Try`. Commit, run `akan install-library util` and `akan install-library shared`, then bring your own edits back from git. The install removes the files 4.0.1 no longer has, and names the ones it kept because you edited them.
  - **Names to change** in your own code, and in a library file you keep your own version of:
    - `User.addBadgeCount()` is `userService.addBadgeCount(userId)`, and `subBadgeCount` the same way. `LexicalDemo` is gone.
    - `SignCode.maxCodeFails` is `maxCodeTries` for one code and `maxDailyCodeMisses` for an account and day. An app that sends codes itself calls `countEmailSend(address)` before `registerEmailCode`.
    - `SignChallenge.isSigninLocked` is `takeSigninTry(accountId, ip)`, whose answer goes to `failSignin` or `clearSigninFailures`.
    - `st.do.verifyPhoneInPrepareUser(userId, phone, { redirect })` takes the phone, or `null` for the draft's own. `User.Util.VerifyPhoneInPrepareUser` takes it as the prop `phone`.
    - `RestrictInfo.until` may be empty. Ask `RestrictInfo.isOver(info)` instead of comparing the date.
    - `PageSession.use(renew)` is `SessionRenewal.use(kind, renew)`, once for `user` and once for `admin`. `userService.renewPageSession` is gone.
    - `EmailApi.getHtmlContent` and `getVerificationCodeHtml` are `AccountMail.passwordReset` and `AccountMail.code`. Code that reads `auth` or `address` of `EmailApiOptions` takes `SmtpMailerOptions`.
    - `signoutUser` and `signoutAdmin` each end both sign-ins. An app that sends its refresh tokens itself passes `pushDeviceId`, the token of that role, then the other's.
    - `SsoMainButton` and `SsoSubButton` submit the form they stand in, so give each a form of its own.
    - `useYjsRelay().providerFactory` is `null` until the document is joined, and `refreshBeforeMs` comes from `@libs/shared/common`.
  - **Stored shape.** `user.foldedAccountId`, the model `pushLog` and an index on who uploaded a file are new, and `restrictInfo.until`, `privFile.purpose` and `privFile.group` are optional. No stored row is rewritten.
  - **What members notice.** The device a password is changed on stays signed in; every other session and connected app ends, as before. A sign-in error stands beside the button instead of in a toast. Signing out ends both sign-ins a browser holds, the member's and the administrator's, also after the access token ran out; before, one of the two went on. The next sign-in does not lead back to the page they left.
  - **Mail.** An app with SMTP mail goes on as it is, and Amazon SES is an option: `mailer: { region, accessKeyId, secretAccessKey, from }`. Only a `mailer.port`, which was ignored, is used now. The two built-in mails look different, and take their language, name and logo from the same option.
  - **Push.** Each push leaves a row in `pushLog` for 30 days, also for somebody who muted pushes; `isRecorded: false` leaves none. A device whose pushes were turned off stays off until they are turned on again.
  - **Uploads and texts.** An uploaded picture no longer says where it was taken (`upload: { keepPhotoPlace: true }` keeps it). `solapi` is no longer needed.
  - **New.** The editor takes files and Notion pages, and an agent can propose an edit in it, which is refused if the person changed that block meanwhile. `eraseGroup` deletes a group of private files with their stored objects. `SignStep`, `SignButton` and `SignProblemNote` are for sign-in screens of your own, and `signup.oneAccountPerMailbox` is one of several new options. `libs/util` gains calendars, color themes, a record of page faults (`FaultWatch`, `FaultIntake`) and hooks such as `useShareSheet`.

  **Pages and forms**
  - **Older browsers.** A page works from Safari 16.4, Chrome 111 and Firefox 128 on. No call to the server worked before Safari 18.4, Chrome 122 and Firefox 131.
  - **A form writes the fields its person changed,** so two people who edit different fields of one record keep both edits. `submit<Model>({ refuseOverwrite: true })` also refuses to replace another person's value once, with `base.error.changedWhileEditing`, which names the field.
  - **Number and date fields** save what was typed: `-5`, `1,000` and the year 2027 were stored as 5, 1 and 1907. An emptied one gives `null`.
  - **What a person did is kept.** A draft outlives a session that ended by itself, a press or a letter before the page was live counts, and the Enter that ends a Korean, Japanese or Chinese composition submits nothing and closes no dialog.
  - **A lost line is a pause.** A page keeps what it shows and reads again by itself, and a move that failed can be pressed again. `{ untilAnswered: true }` does so for a poll of your own, `{ keepalive: true }` sends a last call as the page closes, and a page that went blank because a script did not arrive loads itself again.
  - **Live lists** show a new row whatever they are sorted by, move a changed row to its place, end on the newest of two quick writes, and catch up after a lost connection.
  - **Layouts.** One directly under `page/`, or in a group there, is drawn again when a value it declares changes.
  - **Tabs.** Signing in or out in one tab reaches the others.
  - **Keyboards and screen readers.** Every form and list control of `akanjs/ui` can be found, named and used with either.
  - **Lighter pages.** `akan build` cuts the client code by the routes that load it: the heaviest page of a large app went from 525 files of its own code to 118, and from 1,148 KB to 855 KB. A phone gets a wide picture at its own width.
  - **New options.** `.config({ ssr: "static" })` for a page without JavaScript, `split: "auto"` for fonts, whose first file holds the common Hangul letters, those of menus, dates, shops and settings among them, `router.getDestination()`, and `fetch.uploadFiles(fileList, "<model>")`.

  **Data and queries**
  - **Lists read the index that fits them.** The first 20 of 100,000 rows on Postgres take 0.2 ms instead of 9.5. On SQLite, one project's tasks by score, out of a million rows with a fifth removed, take 10 ms instead of 8.8 s. An index on a list field finds the rows that hold one value.
  - **A filter finds the same rows** on SQLite, on Postgres and in a live list, also where a field has no value.
  - **Writes that were lost are made or refused:** an update below an empty object, an upsert whose filter holds a date or a list, and two writes that meet. A row that lacks a required value can be saved for another field.
  - **Long work lets others in.** A long run of statements on SQLite gives way to other requests, `find().batches(500)` reads a long list in parts, and an `InsightQuery` runs in a process of its own and ends at its `timeoutMs`.
  - **Totals.** `group()` answers totals for each group, and `latestPer()` the newest row of each.
  - **A removal that failed halfway** goes on when `remove<Model>(id)` is called again.
  - **Search** finds a Korean word with its particle, a search inside one tenant no longer reads the others, and rows stay findable while an index is written anew for a changed field.

  **Running a server**
  - **Outages.** While Postgres, Redis or the disk is away, a call that needs it answers 503, with `Retry-After` where it is safe to ask again. The server goes on when it is back. A transaction is stored whole or not at all.
  - **Deploys.** A server that is told to stop tells the proxy first, finishes the requests it has taken and waits for the running job; a job that needs longer goes back to the queue. On one core shared with six busy processes, 139 of 400 stops under load cut some request, and now 3 do.
  - **A page that never ends** no longer holds every page: its worker is replaced after 60 seconds (`AKAN_RSC_WORKER_HUNG_SECONDS`).
  - **An address nobody has** is a 404, also `/llms.txt` and other names with an extension. `sitemap.xml` lists the pages a signed-out visitor can open.
  - **The page cache** serves a visitor with only analytics cookies. `AKAN_ROUTE_CACHE_TRACKING_COOKIES=off` undoes that.
  - **An `interval()` of less than five seconds** runs on one server at a time, also when a server stands still for a moment.
  - **A restore ends in the restored data,** also after one that was cut short, and `akan migrate`'s `list` shows a migration that was cut off as `partial`.
  - **New options.** `cron(…, { timeZone })`, `onServe()`, `AKAN_IMAGE_CACHE_DIR` for a picture cache that replicas share, `AKAN_RSC_WORKER_IDLE_SECONDS`, `docker: { libs: "used" }`, `query(ByteStream, …)` for downloads, `onJoined` for a pubsub, and `WsCredentialRevocation.recheckRooms({ "self.id": [userId] })`, which checks a person's open rooms at once.

  **Agents and MCP**
  - **Conversations go on.** DeepSeek and Gemini 3 get their own thinking back with the next request, which failed with 400. An answer may take longer than two minutes, and a busy provider is asked again, up to twice.
  - **`claim`** in `agentService.loop` runs a tool once when its approval is pressed twice.
  - **A run ends when it is told to,** and keeps the text it had: `onMessage` gets it with `cut: true`.
  - **MCP connections** stay up in both directions, and a picture goes to the model under the type its bytes have.
  - **A client made from `/openapi.json`** reaches the server and sends what it takes. `crossSite: true` lets one mutation take a form from another site's page; check a signature in the form.

  **Files, mail and push** (`akanjs` and `libs/util`)
  - **A file is stored whole or not at all,** an upload that fails says so at once, and reading 300 MB from object storage takes 19 MB of memory instead of 630.
  - **Calls to outside services end.** Mail, texts, storage and pushes each have a limit, and an answer that never came is told apart from a refusal, by `deliverMail(mail)` for a mail and by `util.error.textUnanswered` for a text.
  - **Uploaded images** are decoded within one budget of 120 million pixels a process. Decode a visitor's image of your own inside `ImageDecodes.run(pixels, decode)`.
  - **With `HTTP_PROXY` or `HTTPS_PROXY` set,** the server fetches outside pictures and client documents by name, so let the proxy refuse private addresses.

  **Tools and tests**
  - **`akan verify`** asks whether each app's server can start, and names the file to change when it cannot.
  - **`akan start`** shows a module added while it runs and a service you saved in the open page, which a saved service no longer reloads, says "Build failed" only while it is so, and ends with an exit code when its port is held. In a large app, the typecheck after it takes 21 s instead of 103.
  - **New workspaces typecheck with `bun check`.** An existing one adds `"akan": { "typechecker": "bun" }` to its root `package.json`, and `**/*.tsbuildinfo` to its `.gitignore`. An app that has `ioredis` and `postgres` installed can check with `skipLibCheck: false`.
  - **`akan code`** exits 1 when the model failed, and an undo deletes only what is new since its checkpoint.
  - **`akan subspace push`** is refused while it would undo a customer's commits; `--replace <commit>` puts the workspace's version in their place.
  - **Tests** get 20 seconds each (`--timeout`), a data folder for each file, `holdJobs`, `joined()`, `--shard`, and one set-up file in `srvkit/signalTest.spec.ts`.

  API-breaking: give every endpoint `guards` (`[Public]` to open one), set `JWT_SECRET` outside local, write `info` and `LogLevel` where `log` and `LogLevelInput` were, write each route file as one chain, replace `@Try()` with a `try`/`catch`, drop calls to `Logger.normalizeLevel`, `SignalContext.unguardedOpen` and `assertGuardOnChain`, give an argument of more than 10,000 items its own `maxItems`, ask `AkanError.is(error, "duplicateKey")` where a `catch` looked for `SQLITE_CONSTRAINT_UNIQUE` or `23505`, `await` `SolidQueue.claimJob`, use `execute` and `prepare` of a Postgres connection where its `client` was, add `"prompt-with-rationale"` and `invalidArgOption` where a `switch` covers every camera permission or every `SignalDeclarationErrorCode`, and in `libs/shared` and `libs/util` call `userService.addBadgeCount(userId)` for `User.addBadgeCount()`, read `maxCodeTries` for `SignCode.maxCodeFails`, call `countEmailSend` before `registerEmailCode` and `takeSigninTry` for `isSigninLocked`, hand `verifyPhoneInPrepareUser` and its component the phone, import `refreshBeforeMs` from `@libs/shared/common`, give each `SsoMainButton` and `SsoSubButton` a form of its own, wait for `useYjsRelay().providerFactory`, read `auth` and `address` from `SmtpMailerOptions`, ask `RestrictInfo.isOver` where `until` was compared, and use `SessionRenewal` for `PageSession` and `AccountMail` for `EmailApi.getHtmlContent` and `getVerificationCodeHtml`.

  API-compatible: every other declaration that changed gained an optional parameter, option or member, or is new, so existing code keeps compiling. `SqliteDatabase` and `PostgresDatabase` have their base type now, where it was `any`: only a call to a member they never had is refused.

- Updated dependencies [b9eba2b]
  - akanjs@4.0.1
  - @akanjs/language@4.0.1

## 4.0.0

### Major Changes

- 07596d5: Akan.js 4.0.0. Read **Upgrade notes** before upgrading a workspace that runs 3.5: Bun 1.5 is the lowest Bun Akan.js runs on; lint runs on `bun lint` and formatting on `bun fmt`, so Biome leaves the workspace; signal tests run in a sandbox that reaches no outside host; and the names deprecated in 3.2.0 or earlier are removed from `akanjs`, with those deprecated in 3.3.0 from `@akanjs/devkit`. The steps in order are at `/docs/intro/upgrade`.

  **Highlights**
  - **Bun 1.5 is the floor.** `akan` and `create-akan-workspace` refuse to start on Bun 1.4 and say to run `bun upgrade`. The default Docker image is `oven/bun:1.5.0-slim`, pinned by digest.
  - **Lint runs on `bun lint`,** with the rules `oxlint.config.ts` names. `@akanjs/devkit/lint` exports the preset: `akan.base` holds the built-in and akan rules with their path scoping, `akan.typeAware` the rules that need types, and `akan.compose(akan.base, akan.typeAware, { rules })` adds a workspace's own. The akan rules are a `bun lint` plugin, `@akanjs/devkit/lint/plugin`.
  - **Formatting runs on `bun fmt`.** The `[fmt]` table in the root `bunfig.toml` holds the settings (120 columns, Bun's import order, Tailwind class order), and `akan lint`, `akan verify`, the commit hook and the editor all format through it.
  - **`AKAN_TYPECHECKER=bun`** typechecks with Bun's own `bun check` in `akan typecheck`, `akan verify` and the typecheck of `akan build`. On the framework repository a check takes 0.5 to 1.5 seconds cold where the default takes 5 to 24. It is opt-in: without the variable nothing changes.
  - **Signal tests run in a sandbox.** Every secret-named value of the testing env and the process env (a key, token, password, a URL's password or secret query value) is swapped for a stand-in made for the run, a private key for a fresh key of its kind, and the test server reaches no host but its own and this machine's: a `fetch`, `node:http`, `node:https`, `net` or `tls` connection to an outside host fails where it is made. Before, a path that called a push, OAuth, LLM or other provider reached it with the keys of `env.server.testing.ts`.
  - **Coded errors in the server's ops, migration, log tail and tunnel code,** as the rest of `akanjs/server` already had. Messages are unchanged; branch on `error.code` or `<Class>.is(error)`.

  **Upgrade notes**
  - **Bun.** Run `bun upgrade` to 1.5.0 or newer on every machine, CI included, then `bun install` in the workspace. An app that sets `docker.image` keeps its own image, which must hold Bun 1.5.
  - **Lint and formatting, in one run.** Run `akan update`, then `akan repair lint` once. It writes `oxlint.config.ts` and the `[fmt]` table, deletes `biome.json` after carrying the formatter settings that differ (line width, indentation, quotes, semicolons, the files left out) into the table, takes `@biomejs/biome` out of `package.json` unless source still uses it, rewrites `.husky/pre-commit` to `bun fmt --no-script --staged` and `bun lint`, points `.vscode/settings.json` and `.devcontainer/devcontainer.json` at the Akan.js extension, and rewrites each `biome-ignore` comment. Running it again changes nothing. Commit what it changed, then:
    1. `bun install`, which takes Biome out of `node_modules`.
    2. `bun fmt --no-script`, committed on its own. The repair formats nothing by itself and prints how many files differ; `akan repair lint --reformat` formats in the same run. Imports move into Bun's order and classes into Tailwind's, and nothing changes at run time. The layout stays as it was, except where a Biome setting has no counterpart (an override's own line width) and in a file over Biome's 1 MiB limit, which Biome skipped.
    3. `akan lint-all`, which shows what is left across the workspace, and `akan agent install`, since the agent guide of the older release still names Biome.
  - **Check by hand what `akan repair lint` lists.** A rule level the workspace had set in `biome.json` goes into `oxlint.config.ts` as a third layer under the name the report gives, a level an override held in that layer's `overrides`; a `biome-ignore` with no finding under it is deleted or moved to the line the diagnostic names; a `biome-ignore-start` range becomes `/* eslint-disable <rule> -- <reason> */` and `/* eslint-enable <rule> */`; a Biome setting `bun fmt` has no counterpart for (an override's own formatter settings, a JSON or CSS formatter option, an include pattern that widened what Biome formatted); a `[fmt]` table that was already in `bunfig.toml`, which is left as it is; and a `package.json` script, a workflow under `.github/workflows`, a commit hook or an editor file that still runs Biome or could not be read. `akan doctor` names the repair while a `biome.json`, the dependency or a Biome hook is left.
  - **CI.** A step that ran `biome ci` runs `bun lint --no-script --type-aware` and `bun fmt --no-script --check`.
  - **Refusals.** `akan lint` and `akan verify` refuse a workspace that has no `oxlint.config.ts` or no `[fmt]` table, or that still has a `biome.json`, naming `akan repair lint`.
  - **Suppressions name their rule.** `// biome-ignore lint/plugin: <reason>` becomes `// eslint-disable-next-line akan/<rule> -- <reason>`, and a file-level one `/* eslint-disable akan/<rule> -- <reason> */`. The comment covers the one line below it, and an akan rule written without `akan/` suppresses nothing. `// prettier-ignore` replaces `// biome-ignore format: <reason>` and the class-order suppression: the statement or JSX element under it stays as written. The comment holds those words alone, so the repair puts the reason on the line above.
  - **An unused import is reported, not removed.** `akan lint` and `akan verify` write only what the formatter changes; `eslint/no-unused-vars` is an error to delete by hand.
  - **Rules that read types** (`typescript/no-misused-promises`, `typescript/no-floating-promises`, …) run in `akan verify`, not in `akan lint` or the commit hook.
  - **Three rules were split,** so each has one level: `no-construct-raw-error` (a warning) from `no-throw-raw-error`, `no-attribute-color` (a warning) from `no-inline-color`, and `no-daisyui-color-slot` (an error) from `no-daisyui-legacy-class`, which keeps the component classes as a warning.
  - **Import and class order.** Imports sort built-ins, packages, then relative paths, compared without case, with the names inside one import's braces in the same order; `export * from` lines keep their order. Class order comes from one stylesheet, `@akanjs/devkit/lint/classOrder.css` (Tailwind and `akanjs/ui`), so a class an app defines itself sorts first. Without `node_modules` classes stay as written, and `bun fmt --no-script --check` passes on them: run `bun install` before formatting or checking.
  - **What is formatted.** TypeScript and JSON only, as before: the table's `ignorePatterns` leave every other file as written, and the env files that hold secrets are never formatted.
  - **The commit hook** no longer stages a whole file it formatted: a file with unstaged changes as well is checked, and the commit stops if its staged part is not formatted.
  - **Signal tests.** A test that relied on reaching a real provider stubs the host with `stubOutbound`, or runs by hand with `akan test <target> --live`, which boots on the real testing env with no sandbox, as before. A test that signs in with a value it also wrote into `env.server.testing.ts` gives that value with `configureSignalTest({ env })` instead, or the stand-in refuses it: a 3.x `libs/shared` signs its root admin in with the literal `admin1234`, so port 4.0's `libs/shared/lib/admin/admin.signal.spec.ts`, which makes its own `rootAdminInfo` (with `satisfies Partial<option.ModulesOptions>` where the lib's options have required fields).
  - **Removed from `akanjs`.** Typecheck points at each use.
    - `akanjs/common`: `Logger#log()` and `Logger.log()` are `.info()`, the level they already wrote at (`AKAN_PUBLIC_LOG_LEVEL=log` still boots and means `info`). `cookieHeaderHasAuthToken(header)` is `CookieJar.parse(header).names().some(isAuthTokenKey)`. `readAuthToken(read)` is `readSessionToken(jar).token`, which also tells a duplicated session cookie apart. `FetchPolicy.cache`, `FetchPolicy.onError` and `FetchPolicy.partial` had no effect: an endpoint reuses its answer with `query(T, { cache })`, a caller catches the call's rejection, and a query answers its whole return.
    - `akanjs/client` and `akanjs/dictionary`: `PageErrInstance` and `ErrInstance` are `Err` from `akanjs/common`, and `PageErrConstructor` is `ErrConstructor` from there.
    - `akanjs/document`: `countDocuments(query)` on a model is `count(query)`.
    - `akanjs/fetch`: `parseCookieHeader(header)` is `CookieJar.parse(header)` from `akanjs/common`. It keeps every copy of a duplicated cookie, where the old parser kept the last one.
    - `akanjs/server`: in place of the `@Transaction()` decorator, wrap the method body in `this.transaction(async () => …)`, which every service has. In place of `cookies` on a websocket's `AppWsData`, read `jar`.
    - `akanjs/service` and `akanjs/signal`: `AgentRequestContext` is `AgentTurnContext`, the only context `AgentRelayPolicy.apply` takes now; build one with `AgentMeter.turnOf(account, { ip })`. `.body()` on a slice is `.search()`: a slice is loaded with no request body, so a `.body()` argument never arrived.
  - **Removed from `@akanjs/devkit`,** with nothing in their place: `FileEditor` (`@akanjs/devkit/util/fileEditor`), `selectModel` (`@akanjs/devkit/util/selectModel`), `parseTsConfig`, `collectImportedFiles`, `collectExportedFiles`, `createTsProgram`, `createSymbolCache`, `analyzeProperties` and `getRelatedCnsts` (`@akanjs/devkit/workspace/getRelatedCnsts`), with their entry points; `biome.base.json` and its export; and the `.grit` plugin files of `@akanjs/devkit/lint`. A `RepairReport` may carry `changedFiles`.
  - **The render worker's concurrency cap is gone,** and nothing replaces it. It was off unless `AKAN_RSC_WORKER_MAX_CONCURRENCY` was set, so an app that never set it changes nothing. That variable and `AKAN_RSC_WORKER_MAX_QUEUE` are ignored: remove them at your convenience. The 503 of a full queue (`renderQueueFull`, `renderQueueTimeout`) and its busy page are gone, as are `akan_rsc_renders_in_flight`, `akan_rsc_render_queue_depth`, `akan_rsc_renders_abandoned`, `akan_rsc_render_queue_wait_seconds`, `akan_rsc_render_refusals_total` and the `queueMs` field on a page's request line. `akan_rsc_renders_pending` still reports the renders a worker has not answered.
  - **`NODE_ENV` is read when `akan` runs.** The published CLI used to carry the `NODE_ENV` of the machine that built it, so `NODE_ENV=production akan start` still built development bundles. It now builds them for production, without Fast Refresh. Unset it, or set it to `development`, to get React's development build and Fast Refresh.
  - **`typescript` stays at 6.** TypeScript 7's package exports no compiler API, which sync, the scanners, the transforms and the editor extension are built on. `bun check` is a port of TypeScript 7's checker, so under `AKAN_TYPECHECKER=bun` it can report an error TypeScript 6 accepts: a callback whose parameter is narrower than the declared one, or a union past TypeScript 7's size limit. An editor on TypeScript 7 shows the same errors.
  - **Postgres pool size.** `POSTGRES_URL=…?max=20` now opens up to 20 connections, where it opened one.
  - **`akan deploy-akan --registry npm` no longer publishes.** For maintainers of the framework: a stable release is published by the `npm-publish` workflow dispatched on `main`, and `akan check-release` says whether the current commit can be one.

  **Features**
  - **Tests.** `stubOutbound(host, reply)` from `akanjs/test` answers an outside host's `fetch`, and `outboundCalls()` lists what the server tried. `configureSignalTest({ env })` lays server options over the testing env, merged key by key over several calls and kept as written by the sandbox. `configureTestEnv()` gives a test with no test server the target's `testing` env, so code that reads `getEnv()` runs under `akan test`, and restores it after the file. `getScheduledJobs()` lists the test server's internal jobs, each with whether this server schedules it and why not.
  - **Typecheck.** `AKAN_TYPECHECKER=tsc` names the default checker. Under either one a diagnostic has the same file, line, column, code and message, and one in an env file is reported by position and code alone. Each keeps its own incremental state under `.akan/typecheck`, which `--clean` clears. A check that does not run (an older Bun, a crash, no summary) fails and never passes. `akan typecheck` and `akan build` print each error as one `file:line:col - error TSxxxx: message` line.
  - **Focus.** `st.focus(name)` focuses a field inside the tap that calls it, so iOS opens the keyboard, in Safari and in the native app. The name is the field's `data-akan-focus` or a model field's setter (`setTitleOnPost`). A store action calls `focusField(name)` from `akanjs/client`, before its first `await`. A field the tap has yet to draw gets the focus through a hidden stand-in that raises the keys during the tap and hands them over once the field appears, within `within` ms.
  - **Desktop updates.** `akan publish-update <app> --pack <dir>` signs a desktop pack that `akan pack-update --platform desktop` wrote on another computer, with the update key of the computer that runs it, so each OS's app is built on its own machine while the key stays on one. It checks the pack's archive and delta against its manifest and refuses a pack of another app id or `updates.target`; the target, env, OS and CPU come from the pack, and a given flag must match it. The native build API gains `signAppUpdate` and moves to 0.17.0: install matching versions of `akanjs` and `@akanjs/cli`.
  - **Jobs and server.** An `internal` job's `enabled` also takes a function, asked when a server registers its jobs. A server warns when its event loop stalled past `AKAN_EVENT_LOOP_LAG_WARN_MS` (default 1000; `0` turns it off) since the last metrics sample. `Semaphore` is exported from `akanjs/server`, with `running` and `waiting` counts.
  - **Data.** `purge<Filter>(...args, { limit })` and `purgeMany(query, { limit })` cap how many matching rows one call deletes and return the number deleted. `SqliteDatabase.analyze()` gathers SQLite's planner statistics on demand. `@libs/util`'s `StorageApi` gains `listObjects(prefix?)`, which returns every object under the prefix as `{ path, size, lastModified }`, the `path` being the argument `deleteDataByPath` takes.
  - **UI.** `Load.Units` keeps the list it hands to `renderList` and its pager props across renders while the store list, `filter`, `sort` and `reverse` are unchanged, so memoised children no longer re-render with every parent render. `akanjs/webkit` adds `useElementSize`, which returns `{ ref, width, height }` and reads `0` until measured, and `useMergedRef(...refs)` with `mergeRefs(...refs)`, which hand one element to several refs. `Field.ToggleSelect` infers its item type from mapped `items` under TypeScript 7 as under TypeScript 6; `items` is declared as `readonly (I | { label; value: I; disabled? })[] | EnumInstance<string, I>`, which accepts every array it accepted before.
  - **Common.** `akanjs/common` exports `KeyedQueue`, which runs async work one at a time per string key and forgets an idle key, and `TtlLru`, a bounded in-memory cache whose entries expire at an epoch time and whose least recently used entries are evicted past its maximum.
  - **Coded errors.** `AgeEncryptionError`, `SnapshotCaptureError`, `SnapshotRestoreError`, `OpsCommandError`, `DocPathError`, `MigrationScriptError`, `LogControlError` and `TunnelError`. `akanjs/server` exports `DocPathError` and `MigrationScriptError`, and `akanjs/server/tunnel` exports `TunnelError`. What `ops` prints and its exit codes are unchanged, and a migration script's own mistake still reports the code `failed` in the migrate result. The `errorCodes` guideline lists every code, one row per error class.
  - **CLI.** `akan create-service <name> <app> --endpoint false` writes only the service and its abstract, for a service no client calls. `akan sync` warns when a folder or file directly inside a layer (`common/`, `webkit/`, `srvkit/`, `ui/`, `plugin/`) is ignored by git, which would never be committed. `akan doctor` warns about a tsconfig whose `references` name a missing file, a declared `@types/bun` below 1.5, which `akan update` raises, and a commit hook git does not run.
  - **Build output.** `AKAN_BUILD_METAFILE=1 akan build` also writes the client bundles' metafiles, `client.json` and `client-ssr.json`, beside the backend ones in `local/build-meta/<app>/`. `akan quality runtime` names the line of an object module that keeps its import whole, in the text and as `objectLine` in `--format json`.
  - **Smaller packages and agent documents.** `@akanjs/devkit` ships without its own tests: 1,101 files and 14.1 MB unpacked become 732 and 11.2 MB. `akan build-package` leaves out tests, fixtures, `bunfig.toml` and a top-level `test/` folder no `exports` entry names, and `akan verify-dist-package` fails on a tarball that holds one. The `akanjs` README, the `akan-page` skill and `pageRule` are shorter: run `akan agent install` to refresh a workspace's copies.

  **Fixes**
  - A Postgres URL's `max` sizes the connection pool. The driver kept the URL's value a string and counted it as a single slot, so every query waited behind the one before it. A URL without `max` was not affected and keeps the driver's default of 10.
  - An app running behind a host (`option.hostApps`) gets the host's caller on the `fetch.*` calls its pages make while rendering on the server, where a guard reading `HostContext.of(context)` answered 403 to a page that worked in the browser. The host's headers go only to the app's own API: not to another origin, a client cloned for one, or a call made with `forwardVisitor: false`.
  - `@libs/shared` refuses an MCP client's OAuth token at every `pubsub` and `message` with 403 `shared.error.agentTokenNotAllowed`. `/mcp` publishes neither, yet over the websocket the token could subscribe to any room its account's guards admit. A token an app mints for its own client is left to the app's policy, as before.
  - The script policy's report endpoint, `/_akan/csp-report`, takes at most 30 posts from one address a minute, an IPv6 address counted by its /64. Past that it answers 429 with `Retry-After` and does not read the body.
  - `ScreenNavigator` slides to the right screen and sizes its screens correctly with three or more menus.
  - A workspace's `.husky/pre-commit` runs on `git commit`. The workspace had the hook file, but nothing set `core.hooksPath`. `create-akan-workspace` makes the hook executable and sets it in the repository it creates, never in an outer one; in an existing workspace `akan repair lint` fixes both.
  - `akan workflow` add-field writes into a model that extends a library's model, whose `via()` input named no `field` builder parameter. An input whose `via()` has no builder function at all is still refused, and the message says what to give it.
  - `akan.service.call-in-loop` no longer counts a per-item call to another service's method when that method is synchronous and reaches no service, model or generated query. An `async` method, or one that reaches any of these, is still counted.
  - `no-fallthrough` lets empty `case` labels share the next body across a comment or a blank line, as Biome did, and `typescript/await-thenable` is off in `akan.typeAware`, since it flagged `await st.do.<action>()` and `await router.push()`.
  - A new lib's `tsconfig.json` no longer references a `tsconfig.spec.json` nothing creates, and a lint finding prints its `help` line.
  - A page or layout edit swaps the route in place on Bun 1.5, whose Fast Refresh transform registers a call that takes a function, and a package file with a top-level await is still left out of the dev registry and named in the log.
  - A workspace scan that reaches the same lib from several apps or libs at once scans that lib once.
  - `akan publish-update` says so when nothing was uploaded, before naming where the release goes.
  - `ConformanceEnv.tempDir()`'s `remove` (from `akanjs/test`) retries a folder Windows still holds locked for a moment after a test's server process exits, instead of failing the cleanup with EBUSY.
  - The docs on endpoint `timeout` say that the handler keeps running after the caller gets the timeout, and how to keep a late write safe.
  - Also in 3.5.1 or 3.5.2:
    - A stored document that lacks a field reads the field's declared default, not `null`, in a read that names its fields: through `select`, or on every read of a model with a `field.secret`. A stored `null` stays `null`.
    - On SQLite, a list or count filtered by a field with its own index reads through that index again. The adaptor runs `PRAGMA optimize` at boot and daily; the first boot after upgrading from 3.5.1 or earlier reads each table once, about half a second for a million rows under seven indexes.
    - A production build of a large app on Windows no longer fails with `EMFILE: too many open files`.
    - The published `akanjs` package keeps code that only looks like a comment. Losing it had cut the Linux installer scripts, so `akan build-desktop --installer true` failed before writing the tar.gz.
    - `akan sync` removes a module's generated `index.ts` once none of its component files is left. A hand-written `index.ts` is never touched.

### Patch Changes

- Updated dependencies [07596d5]
- Updated dependencies [07596d5]
  - @akanjs/language@4.0.0
  - akanjs@4.0.0

## 3.5.0

### Minor Changes

- 2eccc94: Akan.js 3.5.0. Read **Upgrade notes** before deploying an app that runs 3.4.0: the field options `min`, `max`, `minlength`, `maxlength` and `type: "email"` are enforced on the server, so a request that passed can now answer 400; partial RSC commit is the only navigation mode and its env flag is gone; on/off env flags all read `1`/`true` and `0`/`false`; one breakpoint vocabulary replaces `Responsive`; and exports that nothing in the framework read are removed from `akanjs/ui`, `akanjs/webkit`, `akanjs/store`, `akanjs/common`, `akanjs/service`, `akanjs/server` and `@akanjs/devkit`.

  **Highlights**
  - **Field limits are enforced.** `field(Int, { min: 1, max: 5 })`, `minlength`, `maxlength` and `type: "email"` are checked by `InputParser` on every endpoint, slice and MCP argument typed as a model input or a scalar, by `purify` in the browser before a form is sent, and are written into the request schemas (MCP tool inputs, OpenAPI `<Model>Input`). Until now they only fed the schema docs and `sampleOf()`.
  - **Partial commit without a flag.** A page that sets `.config({ rscPatchHeadSafe: true })` receives the page alone on a move from a sibling page or from another param or query of itself, and the layouts above it stay on screen as drawn. Every other page is fetched and committed whole, as before.
  - **Every failure carries a code.** Errors thrown by `akanjs/client`, `ui`, `webkit`, `store`, `common`, `base`, `constant`, `document` and `fetch` are `AkanError` subclasses with a `code`, as those of server, service and signal already were. Messages are unchanged; branch on `error.code` or `<Class>.is(error)`.
  - **A phone app's pages hold together.** A swipe back with no page under goes to the app's `indexPath` instead of leaving a blank screen; a tab stays out of sight until it is drawn; a kept layout stays one instance when only a query it declares changes; a language picked with `router.setLang` is kept for the next start and dates follow it at once; a deep link that names a locale opens in it; and a navigation guard is told `isBack`.
  - **A hosted app inside another origin's frame, and one MCP resource per host.** `admit` can take the caller from the address (`segment`) and name `frameAncestors`, so a native app's `app://localhost` page frames a hosted app; `option.setMcp({ auth: { resolve } })` gives each host a server answers its own MCP OAuth resource.
  - **Websockets under load.** A client that cannot keep up holds its replica back through the gateway instead of being closed at 1 MiB, a coalescing room sends only the newest frame to a subscriber that fell behind, and a `message` hands a `Binary` arg over as bytes in one binary frame.
  - **Tests reach the running server.** `getLiveService<T>(refName)`, `runInternal(refName, key)` and `until(read, timeoutMs)` in `akanjs/test`.
  - **Smaller bundles, fewer dev restarts.** Builds drop framework code a bundle never calls (`console-runtime.js` 63.0 kB to 47.5 kB, a CSR page's first script 39.8 kB to 24.3 kB), and a save restarts the dev backend only when the backend imports the saved file.
  - **`akan code`.** An OS sandbox (`--sandbox`) with a policy engine, a read-only plan mode, checkpoints (`/diff`, `/undo`, `/redo`, `/rewind`), a `--coordinator` front session and a sub-agent model of their own.

  **Upgrade notes**
  - **Field limits.** A body carrying `satisfaction: 9` for `field(Int, { min: 1, max: 5 })` used to be stored and now answers 400 `invalidInput` (`Invalid input at data.satisfaction: expected at most 5`). `min`/`max` bound an `Int` or `Float`, bounds included; `minlength`/`maxlength` count the characters of a `String` and, on a list field, the items of the list; `type: "email"` refuses a string without exactly one `@` and a dotted domain. A `null` on an optional field skips the limits, an update is checked only on the fields it carries, and values server code writes itself, plain endpoint arguments (`.body("password", String)`) and fields outside the input model are not checked. Look for fields that set these options and for callers, seeds and fixtures that send values outside them; a limit meant only as documentation belongs in `meta`. A client that validates against the published schema now refuses such values itself.
  - **Admin password.** The shared admin module's `setAdminPassword` refuses a password shorter than 8 characters with `admin.error.passwordTooShort`. The root admin password read from env at boot is not checked.
  - **Partial commit.** Delete `AKAN_PUBLIC_RSC_PARTIAL_COMMIT` from your env files; it does nothing now. A page with `rscPatchHeadSafe: true` was committed whole unless the app was built with the flag and now receives a patch when the kept layouts are the same ones, none of them declares the param or query that changed, the locale and frame settings are unchanged and the page's head fits the 2048-byte patch header; any other move to it is a whole-page commit. For every page, a `.head()` made only of `title`, `meta` and `link` tags is drawn by the `AkanRouteHead` client component, every `/__rsc` request names the page on screen, and a `Link` prefetch is held for the page it was requested under.
  - **Env flags.** `1` or `true` turns a server flag on and `0` or `false` turns it off, in any case: `AKAN_LOG_TO_FILE=false` now disables file logging and `AKAN_LOG_STREAM=true` now forwards every level. A numeric value that is not a positive number (`AKAN_OPS_SNAPSHOT_KEEP=0`, a fractional `AKAN_LOG_MAX_FILES`) falls back to the default, and an empty `AKAN_MCP_CONCURRENT` no longer means "no cap". `AKAN_SUPPRESS_LATE_REDIRECT_STDERR`, `AKAN_DEV_CSR` and `AKAN_DEV_CSR_REBUILD` are no longer read: remove them. The dev CSR page is always the module registry.
  - **`akan start` with `NODE_ENV=production`.** A stray `NODE_ENV=production` (a Bun-loaded `.env`, a CI default) already served in dev mode; the RSC worker and the runtime folder now agree, so the folder `akan logs` reads stays under `local/apps/<app>/runtime`. A production server is unchanged.
  - **Breakpoints.** There is one vocabulary, Tailwind's (`base`, `sm` 640px, `md` 768px, `lg` 1024px, `xl` 1280px, `2xl` 1536px). `Responsive` and `responsiveWidths` are removed from `akanjs/constant`, `st.use.responsive()` holds an `InsetBreakpoint` from `akanjs/client`, and a `Table` column's `responsive` and `showHeader` take those names: below 640px is `base`, not `xs`, and a list that keeps showing on the widest screens names `2xl` too.
  - **Removed from `akanjs/ui` and `akanjs/webkit`.** `useDebounce(callback, states, wait)` is `useDebounce(callback, wait)`; `LegacyModal` and `Dialog.LegacyModal` (use `Modal`, `Dialog.Modal`); `System.Root` (render its children); `Link`'s `noCache`; `Pagination`'s `renderEmpty` (pass `empty`); `KeyboardAvoiding`'s `keyboardSticky`; and the CSR router hooks `useLocation`, `useHistory` and `useCsrValues` (navigate with `router` from `akanjs/client`).
  - **Changed in `akanjs/ui`.** `Model.View` draws `<Empty />` and `<Loading.Spin />` in place of the fixed English texts; `Data.Pagination` no longer draws a lone page 1; `Data.ListContainer` mounts one edit modal for the list instead of one per row; `Field.Phone` honours `minlength` and checks `maxlength` after its phone-number check; `Input.Email` reads `"borderless"` and `"underline"` as `Input` does.
  - **Imports that moved.** From `akanjs/store` to `akanjs/store/agent`: `AgentBridge`, `AgentContext`, `AgentCursor`, `AgentPrompts`, `AgentVisual`, `ScreenReader`, `ScreenImage`, `ScreenSettle`, `ScreenTarget`, `StoreCatalogue`, `StoreSurface` and the rest of the agent runtime; `databaseStateNames` and `formSetterNames` come from `akanjs/common`. From `akanjs/common` to `@akanjs/code/wire`: `CodeTranscript` and every `CodeAgent*` type and `codeAgent*` helper (`CodeAgentClient` and `CodeAgentTransport` are removed). From `akanjs/common` to `@akanjs/devkit/pipeline` (or `@akanjs/devkit/pipeline/plan`, the contract alone): `PipelinePlanSchema`, the plan types and the value lists; the names an `akan.config.ts` `pipeline` uses (`PipelineMilestone`, `PipelineTrigger`, `PipelineActionName` and the OTA types) are exported from `akanjs`. From `akanjs/common` to `akanjs/server/tunnel`: the tunnel wire (`tunnelWireContract`, `tunnelCloseCode`, the `Tunnel*Frame` types); `TunnelDataSocket` and the stream classes are internal.
  - **Renamed statics.** `SignalContext.resolveReturn` and `loadNested` are `ReturnResolver.resolveReturn` and `loadNested` (`akanjs/signal`); `FetchClient.getBaseEndpoint`, `getEndpointFromSlice` and `paginationArgs` are `GeneratedEndpoints.crud`, `slice` and `paginationArgs` (`akanjs/fetch`). Arguments and results are unchanged.
  - **Removed exports.** `akanjs/service`: 41 internals of the LLM dialects and the search, SQL, SQLite and websocket engines (`AnthropicRequestBody`, `OpenaiMessage`, `Fts5SearchEngine`, `PostgresSearchEngine`, `SearchEngine`, `AkanSqlStatement`, `openSolidDatabase`, `WsSocketData` and the rest); adaptor classes and their option types stay. `akanjs/server`: the devtools serializers and their payload types (read the `/_akan/devtools*` endpoints over HTTP), `BuilderRpc` (the build contract types are in the new `akanjs/server/buildContract`), `McpRateLimiter.fromEnv()`, `resolveDevCsrMode`, and the `"restart-builder"` and `"sync-generated"` members of `DevChangeAction`. `akanjs/document`: `QueryFieldMap` (`DocumentQueryEvaluator` takes a model's `FieldObject`), `DocumentSchema.hook` and `DocumentHookName` (use `pre`/`post`). `akanjs/constant`: `PurifyFuncV2`, `ConstantRegistry.isObject`. `akanjs/common`: `getAkanHmrPhase`, `isAkanHmrApplying`, `AkanHmrPhase`.
  - **`ConstantField` and `ConstantStatics` type parameters.** `ConstantField<FieldType, Value, FieldValue, MapValue, Flags, Metadata>` takes its kind flags as one `FieldFlags` object in place of eight booleans, and the `_isRelation`, `_isEnum`, `_isPrimitive`, `_isScalar`, `_isHidden`, `_isSecret` and `_isMap` members are gone; `ConstantStatics` takes one key-channel object. What `via()` and `field()` infer is unchanged: only code that spelled the parameters out positionally needs updating.
  - **Errors.** `AkanRedirectError`, `AkanNotFoundError`, `NavigationRefused`, `RouteArgError` and `RouteArgPending` extend `AkanError`. A `RestClient` request the server refuses throws a `RestRequestError` carrying the response's status in place of 500, a missing required argument in a request body is `requiredArgument` with status 400, and `toError` wraps a non-`Error` reason in an `AkanError` coded `nonErrorThrown`.
  - **Websockets.** A server older than its client answers a `Binary` message frame 400 `invalidMessage`: update a separately deployed server before the clients that call it. A `"queue"` subscriber further behind than `AKAN_WS_BACKPRESSURE_LIMIT` (1 MiB by default) is disconnected on every server, where a replica used to drop frames silently past 16 MiB.
  - **Navigation guards.** A swipe or back button with no page under reaches a guard as a `replace` with `isBack: true`, not a `back`. Code that builds a `NavigationAttempt` itself, such as a guard's test, names `isBack`.
  - **Desktop deep links.** A desktop app opens its deep links itself in the most recently focused window. An app that listened to `urlOpen` on desktop for this drops that listener, or each link opens twice.
  - **Location in a layout.** `ShellState`'s `path` starts from the address bar, so a server-rendered component that renders `st.use.path()` into its markup sees the real path during hydration while the server rendered `/`: read `usePage()` or `usePageLocation()` there. A component that reads `st.use.searchParams()` beside its page's props reads `usePageLocation()`, so it does not mix two pages while the next one loads. A client component a `_layout.tsx` wraps around the page memoizes its provider `value` and sets no state on mount.
  - **Server folders.** `akanjs/server` is grouped into `server/browser/`, `server/worker/`, `server/web/` and `server/shared/`. Every subpath in `exports` still resolves; a deep import of a moved file by its old path names the new folder. Upgrade `akanjs` and `@akanjs/devkit` together, and rebuild the app so its generated root layout follows a query it declares.
  - **Public env in scripts.** Loading `akan.config.ts` no longer writes `AKAN_PUBLIC_*` into `process.env`. A script that read `process.env.AKAN_PUBLIC_LOCALES` right after `app.getConfig()` reads `AppPublicEnv.ofConfig(config)`.
  - **Data.** On SQLite `pull(null)` removes only the nulls, where it emptied the array. `createArrayLoader` queries its keys with `oneOf`, and `createQueryLoader` keys a query by the JSON of its values.
  - **`akan lint` and `akan doctor`.** `akan.file.recommended-max-lines` and `akan.file.abstract-max-lines` are no longer reported: drop them from a script that filters on them. Four layout rules `akan sync` already refused are reported (`akan.layout.lib-internal-folder`, `lib-migration`, `module-folder`, `module-file`), and a `lib/__name/` folder other than `__scalar` is no longer scanned as a scalar. A `*.service.ts` or `*.document.ts` may grow to 2,000 lines; the next `akan verify` drops the `akan.baseline.json` entries now within the limit, and that change is committed.
  - **CLI.** `akan --help` names positionals as `akan <command> --help` does (`[apps...]`). `create-akan-workspace` passes every option but `--registry` to `akan create-workspace` and no longer sends `--libs=false --init=true --sample=true` itself. A new app's or library's own service module is written by the `service` template, and the server env files a fresh clone or a new app gets spread `libEnv` in every environment.
  - **Code built on `@akanjs/devkit`.** The entry `@akanjs/devkit/commandDecorators` is `@akanjs/devkit/command`, and templates are imported from `@akanjs/devkit/templates/...`, not `@akanjs/cli/templates/...`. Builders take a `BuildTarget` (`BuildTarget.production(app)`, `BuildTarget.dev(app)`) where they took `"build" | "start"`. `hasUseClientDirective` is `isUseClient` in `@akanjs/devkit/transforms`, `prepareCssAsset` is `StyleAssets.prepare`, `parseEnvFile` and `DevEnv` come from `@akanjs/devkit/workspace/devEnv`, and `CsrArtifactBuilder.bundleOptions` is `CsrBundle.options`. Removed, with no caller in the repository: `Executor.exec`, `fork`, `spawnSync`, `typeCheck`, `lint` and `getLocalFile` (use `Executor.spawn`); the per-file methods of `TypeChecker` (use `TypeChecker.checkProject`) and of `Linter` (use `Linter.check`); the component and file listers of `SysExecutor` and `WorkspaceExecutor`; `increaseBuildNum` and `decreaseBuildNum`; `LibInfo.libInfos` and `AppInfo.appInfos` (use `LibInfo.infosOf(workspaceRoot)`); the workflow step registry (a step carries its own `run`); and `toIosInfoPlistUsageDescriptions` (use `usagePlistKeys` from `akanjs/native/config`).

  **Features**
  - **Validation and schemas.** `fieldValueExpectation` and `fieldListExpectation` (`akanjs/constant`) are the one check the server and `purify` share; `JsonSchemaModelOptions` takes `constraints: true | false`; `sampleOf()` samples inside `minlength`/`maxlength`. A primitive scalar can declare `static isWireValue(value)` beside `static jsonSchema`, and `st.tool` accepts any scalar that declares the two.
  - **Data model.** `crudEndpointsOf(refName)` and `slicePageArgs` (`akanjs/common`) name a model's generated endpoints for the server mount, the client and the MCP verb lookup; `serializeValue`, `deserializeValue`, `FieldPlan.find(model)` and `plan.entryOf(key)` (`akanjs/constant`); `operatorShorthandOf(value)` (`akanjs/document`); `replicaIdxOf(value)` (`akanjs/common`).
  - **Coded errors.** `ClientRouteError`, `ClientRuntimeError`, `WebkitError`, `UiError`, `ConfigValueError`, `EnumLookupError`, `ScalarError`, `CommonValueError`, `RouteConventionError`, `RestRequestError`, `EventStreamError`, `StoreDeclarationError`, `StoreStateError`, `AgentToolError`, `AgentSurfaceError`, `ConstantDeclarationError`, `ConstantValueError`, `DocumentDeclarationError`, `DocumentQueryError` and `FetchClientError`. The `errorCodes` guideline lists every code.
  - **Navigation.** `router.addNavigationGuard` and `useNavigationGuard` pass `isBack` beside `kind`, `from` and `to`; `ShellState.useSelect(pick)` redraws only when the value `pick` reads changes; `RouteDefinition.carryArgs(wrapper, render)` lets a root layout follow a `.search()` or `.breakpoint()` it declares; `Href.split(href)` (`akanjs/client`) returns `{ pathname, search, hash }`, and the router keeps a second `?` in the search and a second `#` in the hash, as `URL` does.
  - **Language.** A language picked with `router.setLang` is kept in a native app's preferences or, in a browser, an `akan-lang` cookie for a year; a start at an address that names no locale opens in it, ahead of the OS or browser language. A native or desktop app's CSR shell carries the app's default locale in `<html lang>`, and the router sets it to the page's locale.
  - **Hosted apps.** `admit` returns `segment: "~<pass>"` for `/apps/ticket/~<pass>/en`: the app gets `/en`, and its scripts, API calls, socket and redirects keep the pass in their addresses while its cookies stay on `/apps/ticket`. `frameAncestors: ["app://localhost"]` adds origins to that response's `frame-ancestors` and drops its `X-Frame-Options`. Both are applied by the host, so hosted apps need no new version.
  - **MCP.** `option.setMcp({ auth: { resolve } })` takes the request and returns `{ resource, authorizationServers }` for its host, or `null` for the fixed ones. The protected-resource metadata, the `resource_metadata` of a 401, the audience and `Origin` checks and an MCP App view's origin follow it; a token issued for one host is refused on another. `akanjs/common` gains `McpOAuthClient` and `McpWire`, which the server's `RemoteOAuth` and `RemoteMcp` and `akan code` share.
  - **Widgets.** `w.image("logo", { frame })` draws a PNG the app lists under `native.widgets.images` in a widget or Live Activity on iOS, and a `weight` reaches the Dynamic Island.
  - **Tests.** `getLiveService<T>(refName)` returns the test server's instance of a service; `runInternal(refName, key)` runs one `cron`, `interval`, `timeout`, `init` or `destroy` job now; `until(read, timeoutMs = 5_000, intervalMs = 50)` waits on a state and resolves with what it read. `AkanServer.getAdaptor("<module>Internal")` returns a module's internal.
  - **UI.** `Field.Text`, `TextArea`, `Email`, `Phone` and `Password`, and `Input.TextArea` and `Input.Password`, take `inputStyleType`; `Model.Remove` takes `trigger`, `typeNameToRemove`, `confirmLabel` and `irreversible`, and `Model.SureToRemove` is `Model.Remove` with `irreversible` set; `Data.CardList` and `Data.TableList` used alone open their modal for a record the loaded page does not hold.
  - **Service modules.** A service module with no endpoint is its `*.service.ts` and abstract alone: without a `*.signal.ts` the generated `lib/sig.ts` registers an empty signal for it, and without a `*.dictionary.ts` `lib/dict.ts` leaves it out.
  - **Dev server.** A save to a file only the browser loads (`lib/st.ts`, `lib/__client/*`, a constant no server file imports) no longer restarts the backend; the import graph also walks the `workers` entries of `akan.config.ts`. A dev tab reloads when the restarted backend runs another HMR client or dev runtime than the page was served with. Dev saves write stylesheets through the build's optimizer.
  - **Checks.** `akan quality scan` warns about an export of an app's `common/` or `srvkit/` that no other file of the app references (`akan.global.unused-export`). `akan sync`, `akan doctor`, `akan lint`, the workflows, the language server and the editor extension read the module convention from one owner (`akanjs/common`'s `moduleConvention`), so they report the same layout entries. `akan verify`'s added-comment warning and the comment-density check exempt the same directives.
  - **Subpaths.** `akanjs/server/lifecycle/hostPlatform` (`system32Path`, `tarCommand`, `treeKillCommand`, `shellWord` and the rest), `akanjs/server/buildContract`, `akanjs/server/artifact/devBuildRecovery`, `akanjs/common/moduleConvention`, `akanjs/native/config` (`APP_PERMISSIONS`, `usagePlistKeys`, `BASE_PLUGINS`, `APP_CSP`), `@akanjs/devkit/pipeline/plan`, `@akanjs/devkit/verify/*` and `@akanjs/devkit/workflow/specs`.

  **Fixes**
  - An SSR page no longer goes blank for a moment after it loads: the location sync wrote the same query again as a new object, and a layout's client component that redrew for it threw away the server HTML of the page below. `ShellState.set` compares values, not references.
  - `usePageLocation()` on an SSR page keeps the query the page was drawn with while a navigation loads, and a shallow change's query too; a shallow change made while a navigation loads ends that navigation's pending state at once.
  - A phone app's page opened straight from a push or a deep link no longer slides out under a swipe back and stays out.
  - A button inside an element that calls `stopPropagation()` on its touches takes its click without the page having been tapped first.
  - A page switched in place by a tab bar stays out of sight until it is drawn, up to 2 s instead of 300 ms, so the screen no longer flashes the layout's loading fallback.
  - Tabs turned quickly keep drawing: a cache route's page passed over before it was shown stays mounted, and a guard no longer reads a move it did not make as a refusal.
  - A bottom tab the app keeps mounted no longer swipes back onto the page under it.
  - A kept layout stays one instance when the page in front differs in a query the layout declares, instead of drawing itself and every page under it afresh.
  - A phone app's page under the current one is no longer blank during a swipe back when it has a route guard and is drawn afresh, after iOS ended the web process or its screen was released.
  - In a CSR app the not-found and render-failure screens, a stream's load-failed notice, the camera prompts and an action's error toast use the page's locale, not the default one.
  - A deep link whose path starts with a locale (`myapp://ko/cloud`) opens in that locale: a running app pushed it under its current locale, a 404, and a cold start dropped it.
  - Dates follow `router.setLang` without a restart.
  - The in-page agent repairs a transcript by the server loop's rule: a model that reuses a call id across turns no longer leaves the later call unanswered, a second result for one call is dropped, and the results of one assistant message are posted as one `tool` message.
  - The SQLite job queue renews a job's lease while its handler runs, so a job longer than `queueLeaseMs` is no longer claimed again or failed as stalled; a job whose payload is not readable JSON is failed instead of blocking every job of its name.
  - A `pull` update on SQLite stores an array under Bun 1.4.5 (SQLite 3.54), where it stored JSON text, and the elements that stay keep their value: a boolean was rewritten as `1` or `0` and a `null` was dropped.
  - A store selection hands React the same reference while `equals` holds, so a selector that builds a new object no longer re-renders without end, and a selector that throws reaches the component's error boundary.
  - A server built after another in the same process no longer inherits the first one's `setCrossSite` origins or its agent access, request policy, usage, quota and account resolver hooks.
  - A server's pages bundle carries `@akanjs/devkit/pipeline/plan` inside it: a page that reached the pipeline plan contract failed to load in a production image, which installs no devkit.
  - Under `akan start`, a move between two params of one route (`/orders/1` to `/orders/2`) is announced to the screens kept in sync.
  - `SysExecutor.applyTemplate` scans again after it writes a template, so the barrels of that run include the module the template created.
  - `openBrowser` opens a URL on Windows through `rundll32 url.dll,FileProtocolHandler` instead of `cmd /c start`, which read `&`, `|` and `^` as shell syntax, and opens only `http:` and `https:` URLs on every platform.
  - On Windows the CLI runs the system's own `tar`, `whoami` and `icacls` from System32, so `akan subspace`, `akan download-env`, `akan upload-env`, `akan push-update` and `akan secret-env --out` work under Git Bash; a command line it prints to run again is quoted for cmd and PowerShell; and a worker, hosted app or RSC worker that outlives its stop wait is ended with its whole process tree.
  - On Windows `akan build-desktop` and `akan start-desktop --release` check before anything builds whether the app built last is still running from the folder the build empties, and name its `.exe` to quit instead of a bare EPERM or a held `.dll`.

### Patch Changes

- Updated dependencies [2eccc94]
- Updated dependencies [2eccc94]
  - @akanjs/language@3.5.0
  - akanjs@3.5.0

## 3.4.0

### Minor Changes

- Akan.js 3.4.0. Read **Upgrade notes** before releasing an app that runs 3.3.0: a native app's floor is iOS 18.4 and Android System WebView 122, a built CSR page is script chunks under `csr/_akan/`, `AKAN_SSR=false AKAN_CSR=true` serves the CSR document where it served the API alone, a native build calls the domain its `routes` name, and a desktop app posts update reports.

  **Highlights**
  - **Hosted apps.** `option.hostApps({ path, apps, admit })` lets one server serve other built apps under a path. Each is a process of its own with its own env and database, started on the first request under `<path>/<name>` (0.1 to 0.2 s for a small app) and stopped once idle. `admit` names the caller to the app (`HostContext`) and can name a tenant, which gets a process and data of its own. A stopped app is started again for its cron jobs, and its API, websocket, `/mcp` and CSR pages all run under the mount.
  - **A CSR page starts faster.** `akan build` writes the page as content-hashed script chunks, and a route's chunk is read at its first visit; each locale's dictionary is a file the page reads only for the locale it is in; and a first script of about 20 kB sends the start's reads while the bundle is still loading. On a Galaxy S23 an app of 196 routes went from 17.5 MB tokenized at every start to 7.6 MB, first paint from 1.55 s to 1.17 s and the JS heap after start from 125 MB to 48 MB; the per-locale dictionary then took a two-locale production app's first paint from about 1.2 s to 1.03 s.
  - **A server without SSR.** `AKAN_SSR=false AKAN_CSR=true` answers every page path with the built CSR document and starts no RSC worker (the minimal app runs in one 64 MB process), and `option.setCsrHead(fn)` names that document's title, meta tags and canonical link per request.
  - **Routes that draw less.** `layout().config({ keep: true })` draws one instance of a layout for the tab pages under it in a native app, `router.refresh({ scope: "page" })` renders the page and leaves its layouts, and `page().breakpoint("md")` hands the render the screen's width so a pane a phone never shows is not drawn, read or subscribed.
  - **Widgets, Live Activities and controls.** A native target declares `widgets`, and the page stores a view tree and its data: iOS home and lock screen widgets, Android home screen widgets, iOS Live Activities with Android Live Updates from the same template, buttons in a widget, and iOS 18 Control Center controls.
  - **Desktop.** A window can be a small transparent companion that stays on top, sits above the Dock, takes a click without bringing the app forward and stays out of screen capture. A desktop app is released the way a phone app is: update reports, a pack with no key on the build host, a rollback, a `desktop-ota` pipeline action and a Linux install that updates itself.
  - **One build, several servers.** A native build calls the server its target names and prints which, and `setServerOrigin(origin)` switches a native CSR app to another listed server at run time, each server keeping its own token.
  - **`akan code`.** `--profile office` runs the agent in any folder, lean and headless; a `task` sub-agent can run in the background of a warm `--rpc` process; and the engine continues a cut reply, repairs a broken tool call and checks its compaction summary.

  **Upgrade notes**
  - **Native floors.** `akan build-ios`, `start-ios` and `release-ios` build for iOS 18.4 and later (it was 16.0), and `android.minWebViewVersion` defaults to 122 (it was 94) and takes no lower value. akanjs's page code uses iterator helpers, which WebKit has from 18.4 and Chromium from 122: below them every query and mutation threw before it was sent. Rebuild the app. A store build made after this is offered to iOS 18.4 and later only, so iPhone 8, 8 Plus and X are no longer served; an older Android WebView sees the shell's "update Android System WebView" screen. A config that sets `android.minWebViewVersion` below 122 is refused: remove the key or raise it. A page opened in Safari before 18.4 still fails the same way.
  - **CSR build output.** A built CSR page loads script chunks and its locale's dictionary from `csr/_akan/csr/`: a deployment that copied only `csr/*.html` out of the build copies `csr/_akan/` with it. Run `akan sync` (a build does) so `lib/usePage.ts` is regenerated. A query endpoint a page calls at start is sent early at the next start from a record of the last one, so it is called once more when the page stops asking for it between the two: a read that is not safe to repeat should be a mutation. The dev CSR artifact (`AKAN_DEV_CSR=artifact`) and MCP App views stay one file.
  - **`AKAN_SSR=false AKAN_CSR=true`.** A deployment that set both used to serve the API alone and now serves the CSR document; drop `AKAN_CSR` to keep it api-only. `AKAN_SSR=false` alone is still an api-only server.
  - **The server a native build calls.** A build for `debug`, `develop` or `main` calls, in order: `AKAN_PUBLIC_SERVER_URL`, the target's new `serverUrl` for that env, the first domain `routes` give the target's `basePath` for that env, then `<app>-<env>.<serveDomain>` with a warning. An app whose `routes` name a domain now calls that domain. A store build already out keeps its address, and `pack-update --against` it is refused until `serverUrl` or `AKAN_PUBLIC_SERVER_URL` names that address again. Code that read `AkanAppConfig.routePageLibs` reads `routes`.
  - **Desktop releases.** A target whose `updates.report.url` was set for its phones gets reports from its desktop apps too, with `platform` `macos`, `windows` or `linux`, the new `arch` and `keyId` fields and the reasons `signer` and `server`: an endpoint that rejects unknown values makes the app drop those reports. A desktop release build fails when that URL is plain `http://` to another host, as a phone's did. A Linux `--installer true` build writes a `.tar.gz` beside the AppImage. A pipeline executor reading a plan handles the `desktop-ota` action and its two slots where a config lists it.
  - **macOS dev builds.** `akan start-desktop` opens the dev bundle through LaunchServices, not as a child of the CLI, so a dev loop that relied on the terminal's camera or microphone grant gets the app's own prompt once. A second launch of a macOS app without a link takes 0.6 s longer to exit, while it waits for one.
  - **Stores.** A store reached through several roots is registered once and a merged root's prototype is left empty. Code that built a root with `new` to call an action on it goes through `st.do`.
  - **Agents.** `agentService.loop` runs the calls of a round that `approve` allowed even when another call of the round is deferred. An approval screen that assumed nothing of a parked round had run reads the stored results, and an approver that refuses tainted writes may now refuse a deferred call judged after a result that ran beside it. An app that styles `.akan-agent-cursor` with its own `transition` on `transform` reads the travel time from `--akan-agent-travel`.
  - **Preflight.** A native app's preflight answer is kept for two hours (`access-control-max-age: 7200`), so a server that changes the origins it allows (`CrossSiteGuard.configure`) should expect an Android app to keep an answer that long.
  - **CLI.** `akan start-desktop`, `start-ios`, `start-android` and `akan start --dbup` now tear down on SIGTERM and SIGHUP as on Ctrl+C: a process manager that sends SIGTERM has the app and the local database stopped. `akan preview` marks a page that stops at a sign-in form as `auth` instead of `ok`; its exit code is unchanged.
  - **Types that gained a member.** A `switch` TypeScript checks for exhaustiveness, or a value built by hand such as a test fake, needs the new case or field: `CodeAgentEventBody` (`task_start`, `task_end`, `tasks`), `CodeAgentErrorKind` (`malformed_output`), `CodeAgentState.tasks`, `CodeAgentProfile.paths.dirs`, `NativePermission` (`"microphone"`), `RouteArgInfo.kind` (`"breakpoint"`), `PipelineActionName`, `AppPipelineStageInput` and `PipelinePlanActionStep` (`desktop-ota`), `WindowInfo.auxiliary`, `WindowApi` and `WindowHandle` (`setLevel`, `setContentProtection`), a `DesktopContext` (`devServer: null` and `launch.openedUrls`), and `MigrationListItem` and `MigrationPlanResult` (`irreversible: string | null`). `FetchClient.paginationArgs` is a function, `FetchClient.paginationArgs(sortKeys?)`; `FetchClient`'s `origin`, `http` and `ws` are getters and `WsClient.url` can change; a `RouterInstance` an app passes in receives `refresh(options?)`; and `bootCsr` takes a second argument the generated entry passes.

  **Features**
  - **Hosted apps.** `apps` is a record or a function `(name, tenant)` to a spec whose `env` is all the app gets beside the few variables a process needs; `admit(req, name)` runs before every request and socket, ahead of the lookup, and answers with a `Response` or `{ headers, context, tenant }`. An app reads the caller with `.with(HostContext)` (`{ nullable: true }` for `null`) or `HostContext.of(context)`; the host drops every `x-akan-host-*` header a caller sends and the app believes the value only with its host's token. A redirect or cookie the app sends is moved under the mount, a `__Host-` cookie included. `ServerHold.acquire(reason)` and `ServerHold.during(reason, work)` in `akanjs/service` keep an app up for work no open request shows (`{ stopWaits: false }` for work its owner ends itself), and a queue or scheduled job holds while it runs. Every `cron` wakes its stopped app for its next tick: `cron(expr, { wake: false })` opts out, `wake()` names the next due time, and `ServerWake.watch` names one from other code. An app that fails to start answers 503 and is retried after a wait that doubles from 1 s to 30 s. An app's `/mcp` names its resource under the mount. A host with hosted apps runs one traffic replica. An app name is lowercase letters, digits, `-` and `_`; a tenant name up to 64 letters, digits, `-` and `_`.
  - **Hosted pages and prefixes.** An app started with `AKAN_SSR=false AKAN_CSR=true` serves its CSR document under the mount, in a tab or an iframe: the server writes the mount into `<base>`, the client reads it (`getMountPath()` in `akanjs/base`), the router sees `/en/list` while the browser shows `/apps/ticket/en/list`, and API calls, sockets, `resolveServerUrl`, dictionary files and fonts go below the mount. `x-forwarded-prefix` counts only over a unix socket or from a proxy `AKAN_TRUSTED_PROXIES` lists once `AKAN_PREFIX_ADOPT=trusted-proxies` is set. A root URL written by hand is not moved, and server-rendered pages are not served under a mount.
  - **CSR.** `<Link prefetch>` and `router.prefetch` read a CSR route's chunks, and a CSR `Link` prefetches on hover and focus; a native build packs the chunks and dictionary files its page can reach, so an over-the-air update fetches only what changed; `akan-native` warns about a `<script src>` of another origin; `router.setLang` turns the page once the other locale's file is in; early reads go only to the page's own origin and the server the app calls, are replayed only for the account that recorded them and are dropped by a write or `resetAuth`. `setCsrHead` may return a `Response`, writes `og:*` names as `property`, and gives up after 3 seconds. `AKAN_SSR` and `AKAN_CSR` read `True`, `FALSE` and surrounding spaces.
  - **Routes.** A kept layout's readers use `usePathCtx()`, `usePage()`, `usePageActivity()`, `usePageFocusEffect()` or `usePageActivityState()`; `keep` is not inherited and kept layouts nest. `.breakpoint()` reads the screen's media query in the browser and a native app and the `akan-breakpoint` cookie on the server, and the route is drawn again when the screen crosses a declared breakpoint; `akanjs/client` gains `ScreenBreakpoint`, `BreakpointWatch` and `RefreshOptions`.
  - **Server and data.** `migration(title).irreversible("<reason>")` logs a write's paths and new values but not the old ones, and its rollback is refused with the `MigrationError` code `irreversible`. A list's `sort` argument names its keys (`SerializedSlice.sortKeys`) as an enum in the MCP tool schema, OpenAPI and the API explorer, each with its dictionary text, and an unknown key's refusal lists them. A `fetch.*` call made during SSR sends `x-forwarded-host` and `x-forwarded-proto`. `@Try()`, `@Transaction()` and `@Toast()` take both the legacy and the standard decorator call (`MethodWrapDecorator` in `akanjs/server`). `HttpClient.abort(reason)` and `WsClient.retarget(url)`.
  - **Agents.** A resume of `agentService.loop` runs only the calls still without a result and asks `approve` about those alone. `AnthropicLlm` sends a tool schema that names no `type` as an object schema, where Anthropic refused the whole turn. The in-page agent's pointer travels through a run, presses controls within 24 px of the screen's edge and on `display: contents` wrappers, and stays up for 6 s after a turn.
  - **Native apps.** `allowedServerOrigins` per env on a native target lists the servers `setServerOrigin(origin, { persist })` may switch to (a wildcard stands for one label), with `getStoredAuthToken(origin?)`, `clearStoredAuthToken(origin?)`, `serverKeyOf(key)` and the `akan:origin` window event; `bundle.json` records `web.serverUrl`, and `build-ios`, `build-android` and `build-desktop` take `--public-env`. `permissions: ["microphone"]` and `"speech"` put their usage texts on iOS and macOS (and `RECORD_AUDIO` on Android). With `keyboard: { resize: "none" }` the page asks the shell for the keyboard's real state when the app comes back (`Device.reconcileKeyboard()`).
  - **Widgets.** `widgets.kinds`, `widgets.liveActivities` and `widgets.controls` on a native target; `akanjs/client/native/widget` (`setTemplate`, `setData`, `requestPin`, `setControl`, the `action` event, the `w.*` node builders with `w.button(action, children, { toggle })`) and `akanjs/client/native/live-activity` (`setTemplate`, `start`, `update`, `end`, `list`, `getStatus` and the token events); `ApnsClient.sendLiveActivity` in `libs/util`; a plugin manifest may name an `android.res` folder.
  - **Desktop windows.** `createWindow` takes `transparent`, `shadow`, `minWidth` / `minHeight`, `alwaysOnTop`, `skipTaskbar`, `visible: false`, `focusable: false`, `visibleOnAllWorkspaces`, `auxiliary`, `level` (`"normal" | "floating" | "status" | "screenSaver"`), `activates: false`, `contentProtection` and `visibleOnFullScreen`, with `setIgnoreCursorEvents`, `setLevel`, `setContentProtection` and `setVisibleOnAllWorkspaces`. An auxiliary window gets no app menu bar and does not count as the app's last window; a `skipTaskbar` window on Windows is in neither the taskbar nor Alt+Tab.
  - **Desktop releases and plugins.** `akan pack-update <app> --platform desktop [--arch] [--sign] [--notarize] [--previous <archive>]`; `fillManifest`, `manifestBytes`, `updateEnvelope(bytes, publicKey, signature, publicKeys)`, `sealManifest` and `packAppUpdate` in `akanjs/native/api`; `akan publish-update <app> --republish <bundle>`; `{ use: "desktop-ota", platforms: [{ os, arch }] }`, skipped only with the action before `ota`; `akan build-desktop --installer true` writes a Linux install with `install.sh` and `uninstall.sh`; `native.targets.<t>.desktop.infoPlist`; for a desktop plugin `ctx.userPath()`, `ctx.resolveCommand(name)`, `ctx.spawn(cmd, options)`, `ctx.launch.openedUrls()` and `ctx.devServer`. A macOS second launch hands the running instance the link it was opened with, a dev build's tray icon and extra windows load from the dev server, and `localNotifications.requestPermission()` logs why no prompt appeared when the system already denies notifications.
  - **`akan code`.** `--session-dir` (or `AKAN_CODE_SESSION_DIR`), `--system-prompt-file`, `--append-system-prompt-file`, `--add-dir`, `--subagents <n>`, `--subagent-budget <tokens>` and `--compact-at-tokens <n>`; `--resume <id>` with `--json` and `--rpc`; `turn_end` carries `usage` and a typed `error`; the `--rpc` wire gains `task_start`, `task_end` and `tasks` frames, `abort { all: true }`, `task_stop { taskId }`, `shutdown { drain: true }` and `set_auto_compact { tokens }`; the `session` frame carries `canSeeImages`, whether the model sees images.
  - **CLI.** The `add-field` and `add-enum-field` workflows reach a library (`--app shared`) and take `--optional` (`-O`); a dictionary chain out of the conventional order is a warning on apply. `akan preview` says whether to declare `preview.signIn`, that `--anonymous` was passed, or that the session did not reach the page. A dev server suspended for idleness also compares source modification times every 2 seconds, so a save wakes it when macOS reports the change late.

  **Fixes**
  - A model whose slice declares no list gets its `sig` entry: `store(sig.<model>)` threw at module load and every page answered 500 while `akan verify` and `akan test` passed.
  - A workspace that installed akanjs from npm builds the framework's own client components (`.loading(…, { atPress })`'s press fallback, the partial-commit outlet) under the id the server refers to them by.
  - A CSR page whose top or bottom inset is 0 no longer paints its collapsed bar, which showed under `navbarMotion: "page"`.
  - The framework's own system pages (the local "Sub routes" list, not-found and error) no longer overflow a phone-width viewport when the app's stylesheet does not set `box-sizing`.
  - On Windows a gateway serves from a long runtime folder: a replica's socket name is 27 characters at any pid, a socket whose path is still too long binds under the temp folder, where `akan logs`, `akan console` and `akan preview` find it, and one too long there stops the gateway with `unixSocketPathTooLong`.
  - On Windows a file in the filesystem plugin's `cache` base is served by its FileRef.
  - A desktop build rebuilds the native shell after an akanjs upgrade even in a kept cargo target folder, where cargo found the previous release's build fresh.
  - `akan build-package` writes the scanned dependencies into the dist manifest only, leaving the source `package.json` as committed, and skips `*.fixture.*` files, so `@akanjs/devkit` no longer publishes `react-server-dom-webpack`.
  - `ErrorCodeScan` reads a source tree that has no git repository.
  - `akan start`'s builder-gap line says the backend restarts to load the files that changed, not that it keeps running the old ones.
  - A run of `akan code` behind `AKAN_CODE_PROXY_URL` no longer leaves a temporary directory behind.
  - A compiled `akan-office` reads images on a machine other than the one that built it: the image codec's wasm is compiled into the binary, so a `photon_rs_bg.wasm` copied next to it is no longer needed.
  - On Windows `akan secret-env --out` keeps the file to its user when the file carries SYSTEM and Administrators entries of its own, as one written by an elevated process or over SSH does: it was left readable by both and still reported as kept.

### Patch Changes

- Updated dependencies
  - akanjs@3.4.0
  - @akanjs/language@3.4.0

## 3.3.0

### Minor Changes

- 0c6dc44: Akan.js 3.3.0. Read **Upgrade notes** before deploying an app that runs 3.2.0: secret env values leave the build, every page enforces a script policy, a browser session moves to cookies with a one-hour token, the image runs as uid 1000, pages load their client runtime per route, and the surface 3.2.0 deprecated is removed.

  **Highlights**
  - **Pages load what they use.** A server-rendered page loads the stores, endpoint descriptors, constants and dictionary texts of the modules its client code names, the exports and object members it writes out (`Memo.Zone.View`, `Field.Text`), the icons it names, and no store, immer or agent library unless it uses one. In the sample apps the median route of `apps/akan` went from 535 KB to 304 KB of JS (brotli) and an empty page from 202 KB to 171 KB; the lightest route of a 236-route app went from 466 KB to 290 KB. `akan quality runtime` names the file and line that keep a route on the whole runtime.
  - **Secrets stay out of the build.** `akan build` leaves the secret values of `env/env.server.<env>.ts` out of the server it builds. The server reads each from an environment variable and does not start while one is unset; `akan secret-env <app>` lists them and writes a Kubernetes Secret or a dotenv file.
  - **Script policy.** Every HTML response enforces a `script-src` that names each script the framework writes, so the browser refuses any other inline script. `scriptHashes()` and `scriptNonce()` name a page's own, and `/_akan/csp-report` receives the browser's reports.
  - **Sessions.** On `@libs/shared` a web session lives in HttpOnly cookies (`session.cookieOnly`), a browser's access token lasts one hour and renews itself, a revoked session's sockets close at once on every server, a user lists and signs out devices, admin password sign-in can be closed, and a verification code is kept as an HMAC.
  - **Observability.** Request counts and latency for every endpoint and page with a Prometheus and OpenMetrics scrape; one request id through the gateway, the replica, the RSC worker, server `fetch` calls, websocket frames and queued jobs; `Server-Timing` and `db:` spans; OTLP/HTTP export of spans and logs; SQL statements counted by fingerprint with a slow-statement log, `/_akan/app/statements` and a local query-plan check; `option.setErrorReporter` and `option.setClientReport` for server, render, browser and native-shell errors; render admission control.
  - **Agents.** `agentService.loop` loads tools as a run needs them (`search`, `listed`, `toolBudget`, `asked`), sends a history that only grows so a provider's prompt cache holds, and keeps Claude's thinking across tool rounds. A turn's context reaches the model as marked data outside the system prompt, and text someone else wrote (an `@` mention, an `untrusted` block, a `readState` answer) makes the next change ask first. `/mcp` gains `shelves`, `search` (`findTools`, `readTool`) and `structuredContent`. The in-page agent's `navigate` and `goBack` answer once the page they land on has loaded.
  - **Workers and images.** `workers` in an app's or a lib's `akan.config.ts` builds, finds and supervises code that runs in a process of its own (`AppWorker.spawn`). The generated image runs as uid 1000 on a digest-pinned base under `tini`, builds for another architecture (`docker.crossBuild`), prunes in the install layer (`installRuns`), sets its own `env`, writes `variants` with their own env `profile`, and carries `bin`.
  - **Navigation and native.** `usePendingNavigation()`, `Link`'s `pendingClassName`, `.loading(…, { atPress: true })` and `router.backOrReplace(href)`; every route level starts rendering at once (first flush 214 ms to 52 ms under three awaiting layouts). In a native app the page meets the keyboard as a native screen does on iOS and Android, a navbar can ride its page, a page can scroll under translucent chrome, a deep link opens a route with params over the screens `stackOn` names, Android's back closes a dialog first, and a dev build installs beside the store app as "<appName> Dev".
  - **CLI.** `akan code` ships as `@akanjs/code` and asks before a shell command; `akan preview` opens pages signed in and `[param]` routes at declared examples; `akan start` boots the backend beside the first build; a whole-app lint runs about four times faster.

  **Upgrade notes**
  - **Secret env.** `akan build` no longer writes a secret value of `env/env.server.<env>.ts` into the server: a string under a secret-sounding key (password, secret, token, apiKey, privateKey, accessKey, webhook, aesKey, …) at any depth, or a URL with a password in it. The server reads each from a variable named after its place in the env file (`security.sso.google.clientSecret` from `SECURITY__SSO__GOOGLE__CLIENT_SECRET`; `security.jwtSecret` is `JWT_SECRET`, and `database.postgres.url`, `.password` and `.insightUrl` are `POSTGRES_URL`, `POSTGRES_PASSWORD` and `POSTGRES_INSIGHT_URL`) and exits with `secretEnvMissing`, naming each one, while one is unset. Before deploying an image built with 3.3.0, run `akan secret-env <app> --env <env>` and give the server those variables: `--format k8s --out <file>` writes a Secret to reference with `envFrom`, `--format dotenv` a file for `bun --env-file`. Rotate the values that images built before 3.3.0 still hold. A secret-named key whose value the env file computes or imports stops the build: write the string at the key, or `process.env.<NAME>`, which the build leaves as your own read. A key the rule does not recognise (`stripeKey`, a `salt`) stays in the build. `akan start`, `akan test`, `--profile` builds and desktop and mobile builds are unchanged. `SecretEnv.read` and `SecretEnv.json` take no fallback, and `SecretEnv.check()` throws instead of returning a report.
  - **Script policy.** Every HTML response sends `script-src 'self' 'nonce-…' 'sha256-…' 'strict-dynamic' 'wasm-unsafe-eval'` with `report-uri /_akan/csp-report`. An inline script of your own needs `scriptHashes("sha256-…")` in its page's or layout's `.head()`, or `nonce={scriptNonce()}`; a `<script src>` written in JSX needs the nonce; an `onclick="…"` attribute or a `javascript:` URL moves into a handler. Deploy once with `AKAN_CONTENT_SECURITY_POLICY_REPORT_ONLY=on` and read the `[ScriptPolicy]` warnings to find them. The bootstrap script adds the client entry, so `load` and `DOMContentLoaded` can fire before any client code runs: check `document.readyState` before listening, and have a browser test wait for something the hydrated page does. Route state and Flight chunks are `<script type="application/json">` blocks, and the markup has no `<script type="module">` tag for the entry. A proxy or CDN that sets its own `Content-Security-Policy` must allow the app's scripts or leave the header to the app. A frame of your own that draws another server's HTML through `srcdoc` uses `McpAppHost.framePath`. `AKAN_CONTENT_SECURITY_POLICY_SCRIPT_SRC` replaces `'wasm-unsafe-eval'`, and `AKAN_CONTENT_SECURITY_POLICY` still replaces the whole policy.
  - **Sessions (`@libs/shared`).** A browser's access token lives one hour. An app that mounts `Auth.User` or `Auth.Admin` renews it; one that mounts neither calls `refreshSession`, or its open tabs go anonymous an hour after sign-in until the next navigation. `session.cookieOnly` is on: a server-rendered page's sign-in, SSO and refresh answers carry `jwt: ""` and no `refreshToken`, and the page authenticates by cookie; hand the answer to `setAuth` and read the account with `getAccount()` / `getSelf()`. Set `session: { cookieOnly: false }` in `env/env.server.<env>.ts` to opt out, for a page that needs the token itself or is served as the client-rendered view on the server's own host. A native shell, a client-rendered app on another origin, a server and a test keep a seven-day token in the body, asked for with `x-akan-session-tokens: body`: an edge that answers CORS preflights from its own list adds that header. Your own endpoint answering with `makeAccessTokenResponse` passes the request, `makeAccessTokenResponse(token, { req })`. `RevokedSessions.accessTokenDays` is gone; `deniedSeconds` is how long a revoked session stays refused. A Redis ACL that lists channels allows `<key prefix>ws:revoke`. A verification code requested minutes before the deploy answers as wrong once.
  - **Image and chart.** The generated image runs the server as oven/bun's `bun` user (uid 1000) under `tini`. A volume or bind mount an earlier image wrote is root's, so the server stops at boot with `directoryNotWritable`, which names the directory and the `chown -R 1000:1000` to run once; `--user 0:0` keeps a container on root, and a directory a `postRuns` step creates for the server needs the `chown` in that step. A `BlobStorage` subclass with its own `onInit` calls `super.onInit()`. The `infra/app` chart runs the pod as uid 1000 with no privilege escalation and every capability dropped, hands the `sqlite-data` claim to that user in a `volumePermissions` init container, holds the Ingress to `ingress.proxyBodySize: 128m`, and leaves CORS to the app (`ingress.cors.enabled: true` restores the annotations; `option.setCrossSite({ allowedOrigins })` covers `/api` only). An image built with 3.2 or earlier, or a custom image uid 1000 cannot read, needs `podSecurityContext: { runAsUser: 0, runAsGroup: 0, runAsNonRoot: false }`, `securityContext: { capabilities: null }` and `volumePermissions: { enabled: false }`. The Dockerfile opens with `# akan:dockerfile 1` and a marker before each section, so a tool that matched its first line or an instruction reads the markers.
  - **Client runtime per route.** The first `akan build` or `akan start` writes `lib/usePage.ts` and `lib/__client/` beside the other generated files: add `apps/*/lib/usePage.ts`, `libs/*/lib/usePage.ts`, `apps/**/lib/__client` and `libs/**/lib/__client` to `.gitignore`. A page no longer loads a module that no client file of its route names. What that can break: a store, an endpoint or a model reached by a computed name outside the app's `client` barrel; an app store's additions read through the lib's `st`; a slice, init, view or edit object written by hand or deep-copied (`structuredClone`, `JSON.parse(JSON.stringify(…))`), which carries no reference to its model; top-level code in a store or part file the page does not name; and a dictionary key a client component builds from data, which shows as the key in the browser. `akan build <app>` then `akan quality runtime` names each file, line, reason and route. A route that renders a client file exporting `st` keeps the whole runtime. Client entries the same routes load are built as one file, so a file that does work when it loads now does it when any file of its group is first used. A registered model's `_`-prefixed member reads `undefined`, where it was `null`. `Dialog.LegacyModal` loads the first time it renders, so a test waits for its content. A test that replaces `akanjs/client` with `mock.module` passes `ShellState` through, and `msg.*`, `Copy` and a restored theme no longer call a store's own `showMessage` or `setTheme` action.
  - **Removed surface.** `@akanjs/devkit` publishes only the subpaths its `exports` name, with no root alias and no `./*`: `applicationBuildRunner` is `@akanjs/devkit/app/applicationBuildRunner`, types come from `@akanjs/devkit`, and the `akan` command's internals have no public entry. `akanjs/common/*`, `akanjs/server/*`, `akanjs/ui/*`, `akanjs/webkit/*` and `akanjs/client/native/*` are gone as wildcards: import from the barrel or a named entry (`akanjs/client/native/<plugin>` and `akanjs/webkit/usePurchase` still resolve). `setErrorConstructor`, `HttpClientOptions.ErrorCls` and `FetchClient.build`'s `Err` option are deleted, as are `MAX_INT`, `isFilterModel`, `setFilterInfoByKey`, `getDefaultSchemaOptions`, `runWithTrace`, `traceDbQuery`, `isSitemapPath`, `useRscNavigation`, `getSearchParam`, `getBaseSearchParam`, `dictionaryContext`, `groupByOwner` and `ServiceRegistry`. `akan sync` rewrites the generated `lib/sig.ts` and `lib/useClient.ts`.
  - **`akan code`.** A workspace that runs `akan code` adds `@akanjs/code` at its akan version (`bun add -d @akanjs/code@<version>`); code that imported `@akanjs/cli/code`, or the agent from `@akanjs/devkit/codeAgent`, imports it from `@akanjs/code`. On the `local` profile an interactive session asks before each shell command (`[y/n/a]`, where `a` stops asking about that command for the session); `--no-ask-commands` runs them unasked and `--no-ask` drops the network questions too. A program driving `akan code --rpc` answers an `approval` event per command.
  - **Agents.** An `LlmAdaptor` that builds its own messages appends `LlmContext.of(request.context)` to the last user-role content and sends a `summary` message as a user turn (`LlmContext.summary`): `OpenaiDialect.systemPrompt` and `AnthropicLlm.systemPrompt` return the instructions alone. A store for `agentService.loop` messages keeps the new fields whole (`tainted`, `context`, `listed`, `lent`, `providerContent`, and `foundTools` on a summary), and a transcript view skips `context` messages as it skips `summary` ones. A loop whose messages carry `references` or an `untrusted` block is tainted: with no `approve`, each write is answered `writeAfterPageText`. A `stop_reason: "refusal"` throws `agent.error.llmDeclined`, where it read as an ordinary end. In the page, free text no longer rides in the turn's context (a long string, a search param no store declares, a row's title, a value published with `st.expose`, `st.useState` or `useAgentResource`, a zone's label): the model reads it with `readState` or `readScreen`, so a chat or zone that narrows `builtins` lists those two, and instructions that pointed at the context point at the tool. The first change after such a read, or after an `@` mention, asks first (`AgentConfirm.set({ afterScreenRead: false })` turns that off). A context-block field named `untrusted` now marks the block, and `findTools` is a reserved tool name when `search` is set.
  - **Observability.** A trace id is 32 lower-case hex digits and always the server's own; a caller's `traceparent` or `x-request-id` is kept as `link`, which `akan logs --trace` matches, and `AKAN_TRACE_ADOPT=trusted-proxies` lets a proxy `AKAN_TRUSTED_PROXIES` names choose the id. `AKAN_BENCH_SKIP_REQUEST_ID` is gone. `db` and `dbMs` on a request line count SQL statements, not model calls, and a statement of 200 ms or more writes a `SlowStatement` warning (`AKAN_LOG_SLOW_STATEMENT_MS`). `SpanRecord` gains `id`, `parentId` and `startMs`. `/_akan/app/metrics` answers `Accept: text/plain` with Prometheus text (send `application/json` for the JSON) and gains `metricFamilies`; the `jsc…` fields come only under `AKAN_MEMORY_LOG=1`. A deployment whose environment already sets an `OTEL_EXPORTER_OTLP_*ENDPOINT` starts exporting spans: point it at a collector that takes OTLP/HTTP JSON, or set `OTEL_SDK_DISABLED=true`.
  - **Dev routes.** Devtools, Studio and `/__rsc/manifest` answer only `localhost`, an IP address or a host the app names, and any other Host gets 403. A deployed server with `AKAN_DEVTOOLS=true` also needs `AKAN_LOG_DEBUG_HEADER` set to a secret of 32 characters or more. An endpoint registered under `/_akan/`, `/__rsc` or `/__csr` stops the server at start.
  - **Route caches.** A page is keyed on the locale it resolved to, not on `Accept-Language`, and, when every level of its route declares what it reads with `.search()`, on its query sorted and without tracking parameters (`utm_*`, `gclid`, `fbclid` and the rest of `AKAN_ROUTE_CACHE_TRACKING_PARAMS`). Such a page renders with the sorted URL in every mode: read `Accept-Language` with `headers()`, declare a parameter a guard's redirect must pass on, or set `.config({ canonicalQuery: false })`.
  - **Navigation.** In a CSR or native stack a push that changes only the query or hash rewrites its entry instead of stacking: a state opened that way closes with `router.backOrReplace(href)` or `router.replace`, since `router.back()` now leaves the page. A pushed page slides in at once, blank until its content lands unless it has a `.loading()`. A page body runs even when a layout body above it redirects, its output dropped: keep access control in `.guard()`. Under `AKAN_PUBLIC_RSC_PARTIAL_COMMIT=1` a layout is not rendered again when a param it does not declare moves.
  - **Signals and data.** A bare value sent for an array argument over HTTP or WebSocket answers 400 `invalidArgument`: a hand-written body sends `["a"]` (MCP still lifts a lone value). In development and tests a call to a module the server did not mount answers `moduleNotMounted`, where a test met `base.error.unexpectedResponse`. A `new DataLoader(...)` without `copy` hands the callers of a repeated key one result object. Opening an optimized image's URL on its own downloads it.
  - **Native.** An app that lists `external-view` opens no view until `native.desktop.externalView.allowOrigins` names the origins, with `evaluate: true` and `sendKey: true` for the calls it makes. An iOS dev build installs as `<appId>.debug`: register that App ID with its development profile, and send pushes to dev builds with the suffixed APNs topic. Under the new iOS and Android shells a page that lifted its own composer by the keyboard's height drops that lift.
  - **CLI and tooling.** A failed `akan lint` exits 3, and a problem in an env file is reported by position alone. `ssh2` is an optional peer: a workspace that tunnels to a cluster environment runs `bun add -d ssh2` and sets `SSH_TUNNEL_PRIVATE_KEY_PATH` or `SSH_TUNNEL_PASSWORD`, since the built-in default credential is gone. `akan start` binds the port `PORT` names (`AKAN_DEV_PORT` still wins). `akan dbup` publishes Redis and Postgres on loopback in a new `local/docker-compose.yaml`; change the `ports` of an existing one by hand. The base Biome config turns `noUnnecessaryConditions` off (set it to `warn` in your own `biome.json` to keep it), a new workspace pins Biome 2.5.15, and `useArraySortCompare` warns on a `.sort()` with no compare function. The first `akan sync` after upgrading reorders the lib imports of generated files once. Code that builds an `AppConfigResult`, `LibConfigResult` or `DockerImageConfig` by hand adds `workers: {}`, `installRuns: []`, `crossBuild: false` and `env: {}`. Run `akan agent install` to pick up the shorter agent guide and skills.

  **Features**
  - **Client runtime.** `akan sync` writes one piece per module under `lib/__client/` and the page runtime `lib/usePage.ts`; a slice, init, view or edit object carries its model's reference (`_runtime`), so `Load`, `Model` and `Data` load that model alone; a route's dictionary is packed by module with the API descriptions in a file of their own (`Translator.ready(lang, key)`); an object's members and a file's exports are modules of their own, a workspace's own `Field` wrapper included; client entries the same routes load are one file; each `react-icons` icon ships once; a page runs one copy of `akanjs/client`; the form-field agent tools, `Dialog.LegacyModal` and the gesture library load on first use; `ShellState` in `akanjs/client` reads the path, theme and toasts without the store; client files under 1 KB are served compressed; a build writes `route-files.json`; and the development server loads what a production page loads.
  - **Rendering and navigation.** `usePendingNavigation()` and `pendingClassName` on SSR and CSR alike; `.loading(…, { atPress: true })`; a query-only move keeps the page drawn instead of remounting it behind its `.loading()`; `router.backOrReplace(href)`, and `router.backOrFallback()` closes a tab the app opened; server route levels and CSR layers start their renders together, sharing a query two levels ask; a tab is drawn before it shows; a partial commit renders the page alone when only a param or query no layout declares moves; `.config({ overlay })`, `navbarMotion: "page"` and `stackOn`; `Dialog.Modal` plays a leave animation (`data-leaving`); `isNotFoundView()` and `isRedirectMove()`; the HTML cache answers `X-Akan-Cache: BYPASS` with `X-Akan-Cache-Reason` for a page it does not keep, holds a not-found URL out for 60 seconds at most and stores a page as the bytes it streamed; a page asks for its stylesheet before its chunks.
  - **Server and data.** `workers`, `AppWorker.spawn` and `AppWorker.pathOf`; `option.setErrorReporter` and `option.setClientReport`; `akan_endpoint_*`, `akan_page_*`, `akan_route_cache_lookups_total`, `akan_db_statement*`, `akan_live_rooms`, `akan_room_replay_bytes` and `akan_pubsub_buffered_messages`; `AKAN_RSC_WORKER_MAX_CONCURRENCY` and `AKAN_RSC_WORKER_MAX_QUEUE`; `rscFirstRenderMemory` under `AKAN_MEMORY_LOG=1`; `WsCredentialRevocation.revoke`; `SignalSerializer.httpRoutesOf`; `configureSignalTest({ enableModules })`, and a signal test's fetch opens its socket on first use; a handler may return a constant with an `.optional()` field unset (`ServerReturnModel`); a loader sends at most 500 keys a query and asks for each key once; every page of a list is one SQL text and an insight one statement; under `akan start` the API answers while the first build runs.
  - **Agent and MCP.** `agentService.loop` options `search`, `listed`, `toolBudget` and a toolkit's `instructions` and `asked`; a compaction closes toolkits the kept messages do not use, and `compact.at` counts tools, instructions and context; `AnthropicLlm.of(option)` with `body` and `betas`, thinking replayed as `providerContent`, and a page's lent tools kept in place (`lent`); a failed turn is logged once (`LlmOverflow.failed`); `LlmContext`; `AgentNavigate.set({ description, settle })`, `ScreenSettle.loaded()` and `isLoading()`; a write's change report marks what it leaves out `withheld`; `option.setMcp({ shelves, search, structuredContent })`.
  - **Image and deploy.** `docker.crossBuild`, `installRuns`, `env`, `variants` with `profile`, `baseSetup: false` and `image` per architecture; a generated `.dockerignore`; `@akanjs/devkit/akanConfig` exports the Dockerfile generator (`dockerfileOf`, `dockerfileLayoutOf`); `bin` entries are fetched for `linux-x64` and `linux-arm64` into the image; a lib takes `workers` and a `script/` folder; `routes[].syncPageLibs` chooses the lib pages a `basePath` mounts.
  - **Native.** Page-level keyboard avoidance (`KeyboardRide`, `data-akan-keyboard-ride`, `data-akan-keyboard-overlay`, `nativeKeyboardEasing()`); `native.ios.hideFormAccessoryBar`; `ios.debugAppIdSuffix` and `debugAppNameSuffix`; a plugin manifest `scope` with `required: true`; the ML Kit document scanner in the pinned Maven lock; Android's back closes the newest open surface, with `useEscapeKey(active, onEscape, { back: false })` to keep it for the page; a native page reports its errors when `setClientReport` is on.
  - **`@libs/shared`.** `setAdminSsoPolicy({ canPasswordSignin })`; sign-in sessions with a device kind, user agent, network prefix and `lastUsedAt`, listed and revoked by their user; `setSecuritySignalHook` (`signinLocked`, `refreshReuse`, `newDeviceSignin`); `option.setSessionRefresh` renews an expired token before a page renders; `SignCode`.
  - **CLI.** `akan secret-env`; `akan code --no-ask` and `/allowed`; `akan preview` with `preview.signIn`, `preview.examples`, `--as`, `--anonymous` and `--wait-for`; `akan start` restarts only the backend on a signal or dictionary save, keeps its build caches between runs and prints where the start's time went; `akan test`, `akan preview` and `akan verify` take their list as separate words; `akan verify` lists an added comment once and writes its build check to `dist/verify/<app>`; `akan build` prints one plain line per phase off a terminal, fails when a client file imports server code or the pages bundle would import `react-dom/server`, and keeps every base path's CSS class scan cached; `akan sync` seeds a worktree's missing env file from the main checkout, removes a module folder left with only its `index.ts`, and settles in one run with libs in a fixed order; `akan update` waits until the registry serves every package of a release; `create-ui` writes a Zone or a Util, for a service module too; a workflow plan names the flag of a missing input; `akan lint-all` runs Biome once; `akan --version` loads no command module; a new workspace lists no `tailwindcss`.
  - **Agent guide.** The generated `AGENTS.md` gains a Read First section and is about 9% smaller, the path rules a fifth shorter, and the skills no longer repeat a rule the agent already loaded. The published packages leave `CHANGELOG.md`, `ARCHITECTURE.md` and `CONTRIBUTING.md` in the repository.

  **Fixes**
  - A page no longer shows a broken character where React's 4 KB output buffer ended inside a multi-byte character (Korean, Japanese, an emoji).
  - A built `main.js` sets its build's env before React loads: `bun main.js` on a host with no `NODE_ENV` loaded React's development build and failed every server render.
  - A query or mutation called with an empty path argument fails with `base.error.requiredArgument` before it is sent, and an API path that names no endpoint answers a JSON 404 `routeNotFound` instead of the page.
  - A WebSocket frame whose `key` names a member of `Object.prototype` answers 404, one whose `data` is not an array 400 `invalidMessage`, and an MCP `POST` whose body is `null` 400, where each answered 500.
  - A publish to a pubsub room whose `String` argument is `""` reaches its subscribers, and an own `__proto__` key in a room argument is part of the room id.
  - A `load<Model>Many` with more ids than one statement takes loads, a batch function that throws rejects its callers, and on SQLite a read by a list of ids goes through the primary key (6 ms to 0.03 ms at 20,000 rows).
  - The SQLite cache sweeps expired entries in batches through an index, and a `get` that saw an expired entry no longer removes the value another process just wrote.
  - A Tailwind class marked important (`h-0!`, `md:!h-0`) compiles with `!important`, and a stylesheet that uses no Tailwind skips its compiler.
  - A package's module worker (Excalidraw's font subsetting) loads in a production build.
  - `Input` drops its invalid message when the value is emptied.
  - `st.do.<action>` stays the same function when a later store root repeats its store, and in development `st.use`, `st.do` and `st.slice` throw on a key no loaded store declares.
  - In a CSR app a redirect from a page out of sight no longer leaves a blank page, and a fetch-handle field nobody read no longer rejects unhandled.
  - On iOS the camera and the in-app browser present `.overFullScreen`, so the page under them is not suspended and reloaded, and a native `indexPath` with a query opens on that page.
  - A precompressed asset is streamed from disk (about a quarter of the CPU per request), a render sends the client manifest to the RSC worker once (a burst of cached pages from about 38 ms to 7 ms at the median), and a server's bundles carry less code it never runs.
  - `/_akan/image` responses carry `nosniff`, a sandboxing `Content-Security-Policy` and `Content-Disposition: attachment`.
  - `create-module` scaffolds the `inPublic` slice with a `.desc()`, and `akan build` and `akan verify` print no `File Create:` line per output file.
  - On Windows, a route build no longer bundles an `akanjs/client` file it reached by an absolute path a second time, a per-file typecheck reports that file's errors, `akan secret-env --out` keeps the file to its user through the file's access list, an env file's lint and type diagnostics name it with `/`, and an RSC worker that exports OTLP flushes before it stops.

### Patch Changes

- Updated dependencies [0c6dc44]
  - akanjs@3.3.0
  - @akanjs/language@3.3.0

## 3.2.0

### Minor Changes

- 038d918: Akan.js 3.2.0. Read **Upgrade notes** before deploying an app that runs 3.1.1: unguarded endpoints, log levels, the `Err` class, loaders, SQLite transactions, exit codes and a CLI version check change behaviour.

  **Highlights**
  - **`agentService.loop`.** A server-side agent run over the `/mcp` tool catalogue, in-process, with `toolkits`, `remotes` (other MCP servers), `clientTools` (a screen the member has open), `ask` (a question parked between runs), `answer`, overflow retry, and a read rule that counts what a run reads as untrusted. `plug(AgentToolsRole)` runs the catalogue as a given account; `mcp: "agent"` keeps an entry off `/mcp` for the in-process agent only.
  - **Akan Graph and Akan Studio.** `get_graph` (MCP) returns the Akan Graph, read from source with no dev server: models, scalars, slices, endpoints with guards, services, jobs, adaptors, routes, layouts, the framework itself, and the Change Map for `since: <revision>`. `akan start` serves Studio at `/_akan/studio`, and it opens from the CLI and the editor.
  - **Editor support.** `@akanjs/language` resolves names Akan.js derives (`fetch.initMemoInPublic`, `st.do.setNameOnMemo`, `this.memoService.listByName`) and ships `akan-language-server`. The VS Code / Cursor extension opens a module side by side, runs `akan verify` and workflows, and publishes from CI to the VS Marketplace and Open VSX.
  - **Secure defaults.** Signals, websocket rooms, MCP, OAuth, the agent relay, the server edge, the ops channel, native builds, `akan code`, the CLI's tunnels and workflows, and the in-page agent each take the narrower default. Every change names how to get the old behaviour back.
  - **Faster pages.** Every SSR page loads 72K less framework JS (22K less Brotli); client modules preload from `<head>`; Link prefetch; Flight rows share inline scripts; one preloaded font face per family; faster RSC decoding and store writes; a route JS budget (`akan build --check-budget`).
  - **Realtime.** Per-socket, per-caller and per-model room limits, subscribe budgets, gateway subscribe acks, per-model live-sync routing, Redis room sharding, resync after a Redis outage, and an outbox limit for a down socket.
  - **Native.** `external-view` on Linux (Wayland and X11) with `sendKey`; Android 12 launch crash fixed; AppImage relaunch; tighter CSP, external-link, temp-folder and update defaults.

  **Upgrade notes**
  - **Guards.** An endpoint, slice query or pubsub room that declares no guards is refused with 403; open it with `[Public]`. Outside local operation a server whose signals declare a guardless endpoint stops at boot and names each one. `AKAN_UNGUARDED_ENDPOINTS=open` answers them as before. A slice whose `guards` leaves out `root` mounts no root list or insight. `guard(name)` refuses until `canPass` is overridden.
  - **`Err`.** Every `Err` is one class, `Err` from `akanjs/common`, and an `AkanError`. `err.code` is always set (a generalized failure's code, else its status's code), so `{ ...err }` now holds it. `Err.NotFound.is(error)` also requires status 404. Check across a page bundle and the framework with `Err.is`, not `instanceof`. `setErrorConstructor`, `HttpClientOptions.ErrorCls` and `FetchClient.build`'s `Err` option are deprecated.
  - **Coded failures.** The signal, service, server, route-tree, RSC and client facets throw coded `AkanError`s instead of a bare `Error`; messages and statuses are unchanged. A production 500 shows the status reason and code only. `bun run error:codes` lists the codes. A failed tool call and a failed agent turn carry a `code`.
  - **Log levels.** A failure under 500 logs at `warn`, a 5xx is one `error` record with `type` and `stack`, a declared error, a 429 and a by-id read of a missing id log at `debug`, and a crashed RSC worker logs at `warn`. Alerts and `--level error` filters see fewer lines. A page `redirect()` is `ok` at `info` with its 3xx status, and `notFound()` is `warn` with 404. Every log record reaches ndjson stdout, and a request line is never folded.
  - **Loaders.** A loader no longer shares a batch between a transaction and the requests outside it, and each caller gets its own document. A loader that keeps its keys forgets them when the model is written; a write by query clears every kept key of the model, and `cache: true` keeps the 10,000 most recent keys. A custom `DatabaseAdaptor` can implement `transactionKey()`; a `batchScheduleFn` must run its callback in the caller's async context.
  - **SQLite.** Work outside an open `this.transaction()` no longer sees its uncommitted rows, on `:memory:` or a non-WAL file either. `SqliteDatabase.getMeta` and `listMeta` return promises, so await them. A reader pays one database copy per transaction on `:memory:`; past a few tens of megabytes, put the database in a file.
  - **Indexes.** A boot keeps an index the release no longer declares and warns about it. After every instance runs this release, run `akan migrate <app> prune-indexes` once. `migrationActions` gains `indexes` and `prune-indexes`, so code that switches over every action needs the two cases.
  - **Websockets.** A socket holds at most 256 rooms, a caller 2,000 per process, a model 50,000 evaluated live rooms; a subscribe past a limit gets a 429 frame coded `liveRoomLimit`. Subscribes are budgeted at 1,000 a minute per socket and 10,000 per caller. A `pubsub` room's `onResync` also runs after Redis returns; a custom `WebsocketAdaptor.onRecovered` handler now takes the held rooms. A down socket keeps at most 100 emits.
  - **Gateway.** `/_akan/app/ready` answers 503 while no replica's RSC worker can render. A subscribe is acknowledged once the gateway routes the room.
  - **CLI.** A CLI whose major.minor differs from the workspace's `akanjs` refuses every command that writes, with exit 2; run `akan update`, or set `AKAN_ALLOW_VERSION_MISMATCH=1`. Exit codes: 2 for usage and unknown targets, 3 for failed checks (`verify`, `typecheck`), 130 for an interrupted prompt; a script that tested for exit 1 tests for non-zero. With `--json`, a failure ends stdout with `{"ok":false,"error":"<message>","code":"<code>"}`. `akan doctor` exits 1 on `"status": "failed"`; `akan workflow plan`, `apply` and `validate` exit non-zero on failure. A shell `AKAN_PUBLIC_ENV` now outranks the workspace `.env`, and `akan build --env <env>` builds another environment.
  - **Package budget.** `akan lint` and `akan verify` hold each package under `pkgs/` to the file, function and class budget. Run `akan quality baseline` once in a workspace whose packages are over it. `akan verify` also typechecks every app and lib that uses a changed lib.
  - **Secure defaults.**
    - Write tools in the in-page agent confirm by default (`submit`, `create`, `update`, `send`, `export` and the rest, not only `remove`); opt out with `{ confirm: false }`. Page text reaches the model fenced as data, and a transcript belongs to one account.
    - A `FetchClient` sends its session token only to its own origin; pass `clone({ origin, jwt })` to send one elsewhere.
    - A connection idle for 120 s closes (`AKAN_IDLE_TIMEOUT`), a body is capped at 128 MiB (`AKAN_MAX_UPLOAD_BODY`) and 16 MiB for a non-multipart one (`AKAN_MAX_REQUEST_BODY`), `akan start` binds 127.0.0.1 (`AKAN_LISTEN_HOST=*` restores it), and HTML carries `Cache-Control`, HSTS and a `frame-ancestors` policy.
    - The dev server answers only `localhost`, `*.localhost` and IP hosts unless `AKAN_ALLOWED_HOSTS` is set.
    - A 500 shows its message and stack only under `akan start`, `NODE_ENV` `development` or `test`, or `AKAN_ERROR_DETAIL=1`.
    - `ops snapshot` outside local operation needs `AKAN_BACKUP_RECIPIENT` or `--allow-plaintext`; the ops key must differ from `AKAN_MACHINE_PUBLIC_KEY`.
    - `/__rsc/manifest` is dev-only (`AKAN_EXPOSE_RSC_MANIFEST=1`), and health detail, metrics and devtools need a local dev runtime.
    - Filter arguments are parsed against their declared type and an `Any` filter argument throws at declaration; `q.search()` text is capped at 32 terms and 1000 characters.
    - The image optimizer refuses non-public remote hosts (`images.dangerouslyAllowLocalIP`).
    - The CLI's tunnels listen on loopback and check the SSH host key, workflow commands run without a shell, `akan download-env` copies only env and secret files, a Dockerfile built with `AKAN_PUBLIC_ENV=local` needs `--build-arg AKAN_ALLOW_LOCAL_IMAGE=1`, and `akan code` asks before network access and trusts a repository's MCP servers and extensions only after one terminal approval.
    - MCP rate-limits an unverified bearer by address, checks the browser Origin, and bounds client registration; the agent relay refuses a request past fixed limits with `agent.error.requestRefused` (413) unless a policy sets its own.
    - Native builds ship a Content-Security-Policy, open only `https:`, `mailto:` and `tel:` links, and recheck a downloaded desktop update before installing it; `updates.windowsSigners` and `updates.expiresIn` are new.
  - **UI.** `Field.Switch`'s on position is `primary` (pass `variant="accent"` for the old look), and two `Data.Item` status tags change color. `useCamera` and `useGeoLocation` no longer send the user to Settings after a denial. A page `.head()` can set `theme-color`, and a level that writes an image no longer inherits the image tags above it. `--akan-theme-color` drives the browser's `theme-color`.
  - **Libraries.** The `shared` and `util` libraries `akan install-library` copies are refreshed; compare your copy. In `util`, `security` and `security.jwtSecret` are optional in `ModulesOptions`. `libs/shared` keeps its SSO and refresh cookies on `__Host-` names outside local.
  - **Other.** `LLM` stream endings are read more completely: a cut tool call ends as `length`, and unparseable arguments in a finished answer get `argsError` and the code `invalidArgument`. `ConformanceEnv.has` fails instead of skipping when `AKAN_TEST_REQUIRE_BACKENDS=1`. A new workspace has no `patches/` folder, no `agent:sample:*` scripts and one `setup:agent` script; `create-akan-workspace` no longer hangs when `akan` is not on PATH.

  **Features**
  - **Agent.** `Agent.Chat` modals and toasts stack above the panel and its header takes a node; the tool row is the `AgentToolRow` override slot; a restored transcript that ends on an unanswered `askUser` reopens on it; a turn its caller stops is billed at what the provider plausibly charged, and every turn the quota passes is billed.
  - **Rendering and navigation.** `{ static: true }` page apps answer a host that asks for script-less HTML; `i18n.localePrefix: "as-needed"` serves the default locale unprefixed; a route guard receives `{ path }` and `signedIn({ path })` adds `?redirect=`; a failed route level or `Load.Stream` draws a notice with "Try again" in its own place; `router.refresh()` in CSR no longer reloads the document; a lazy chunk the server no longer serves reloads the page once; `forwardVisitor: false` keeps a render cacheable; a query takes `signal` and identical in-flight queries share one request.
  - **Data.** `create<Model>Many(rows)` runs every row through `_preCreate`, `_postCreate` and the document hooks; `bulkWrite` runs in one transaction; a cascade removes a long array's documents 200 ids at a time; `Binary` arguments are typed `Uint8Array<ArrayBuffer>`; a hidden `.optional()` field is optional in create inputs; store form setters and writes cost about one copy of the state; `onError` on store writes receives the failed request's dictionary error.
  - **Server and ops.** `/_akan/app/ready`; `RestartSchedule` shared by every child-restart loop; a single-flight `cache` endpoint; stopped or failed starts tear down what they brought up; the Redis WebSocket adaptor shards channels per room and model and flushes publishes on shutdown; a log stream stops growing for a client that stops reading; missing assets answer `no-store`.
  - **CLI.** `akan test --parallel=<n>`, `--junit <path>` and `--coverage`; `akan build --env`; a `rename-key` workflow; `akan remove-module pokedex:_billing` removes a service module; `akan create-workspace` works in an existing folder, without sample code, and without a git identity; `akan preview` opens `/_akan/studio`, `/openapi.json` and `/mcp` as written and restarts a dead browser; `akan verify` reports step durations and gives a dictionary hint for a missing key; commands without a terminal take the workspace's only app, lib or package, and remove commands never pick a target themselves; release candidates publish from CI with npm provenance.
  - **Native.** `external-view` and `sendKey` on Linux; Android 12 and 12L launch fix; AppImage relaunch; a `single-instance` pipe that another account cannot own on Windows.
  - **Types and styling.** A new app's default style is Pretendard with -3% letter spacing, even sizes from 12px, 150% line height for wrapping text and `leading-auto` for one line.

  **Fixes**
  - A dev page keeps its styles after a stylesheet change arrives with a pages rebuild; idle-suspended dev servers apply every save, stay awake when work arrives, and stop cleanly; `[BarrelAnalyzer] ERROR scan failed` is gone; a backend replica's builder answer no longer reaches its replacement.
  - A page that renders a string of 1024 characters or more renders and hydrates whatever its lines say; a page cut off by a disconnected client, or one that streamed an error, is no longer cached; partial RSC commit (`AKAN_PUBLIC_RSC_PARTIAL_COMMIT=1`) patches real pages, replays patches from cache and cancels overtaken navigations.
  - In production, a render error no longer reaches the browser as its message; reading the client address from a crafted forwarded header no longer stalls the server; `happy-dom` peers ask for `^21.0.4`; the pi agent packages move to 1.5.2, dropping undici and minimatch advisories.
  - The build lock records its host and survives a dead remover, a Windows antivirus hold and a devcontainer; `akan` no longer rebuilds the dev CLI from a command it runs; the typecheck behind `akan verify` and `akan build` uses its incremental cache.
  - Internal: the largest classes and methods in `akanjs`, `@akanjs/devkit` and `@akanjs/cli` are split by concern with unchanged public members, and the `akanjs` facets import sibling files instead of their own barrel and list every export by name.

### Patch Changes

- Updated dependencies [038d918]
  - akanjs@3.2.0

## 3.1.1

### Patch Changes

- 39d5902: Akan.js 3.1.1. Read **Upgrade notes** before deploying an app that runs 3.1.0: sessions, proxies, the status routes and a few boot checks change, and `akan lint` gains gates a workspace adopts with a baseline.

  **Security**
  - **Build files.** In 3.1.0, `/_akan/styles/` and `/_akan/fonts/` resolved an encoded `..` against the whole build folder, so a request such as `/_akan/fonts/..%2fserver%2fpages-<hash>.js` could read any file in it, the server bundle and `base-artifact.json` included, through the gateway too. They now serve only from the build's `styles/` and `fonts/` folders. Upgrade any internet-facing 3.1.0 deployment.
  - **Session cookie.** Outside local the session cookie is `__Host-jwt:<appName>`, a name a browser accepts only from the app's own host over HTTPS at `Path=/`, so a sibling subdomain or a parent domain can no longer plant one. A request that carries the session cookie more than once reads as signed out — on the server, in SSR fetches, on websockets and in the browser — and an `Authorization: Bearer` header still wins. The server expires the duplicated copies of an unprefixed session cookie it can name (a local server's `jwt:<appName>`, or a name a library adds with `SessionCookies.watch(name)` from `akanjs/common`) and logs the name, the count and the host, never a value. A cookie name is trimmed of space and tab only, as RFC 6265 does, so a name padded with other whitespace never reads as a `__Host-` cookie. Outside local, `libs/shared` moves its SSO state, sign-up token and refresh cookies to `__Host-` names too, and reads a refresh cookie sent twice as absent.
  - **SSO origin.** `libs/shared` no longer builds the provider's `redirect_uri` from a cookie the sign-in page set. The server takes the origin from the request, trusting `x-forwarded-host` and `x-forwarded-proto` only from a trusted hop, and outside local refuses a host that is not the app's own with `shared.error.invalidSsoOrigin`. The native SSO start uses the same origin and check.
  - **Status routes.** Outside local, `/_akan/app/health` answers an anonymous caller only `{ status }` (`running`, or `stopping` while it drains) with 200, and `/_akan/app/metrics` answers 401. `Authorization: Bearer <AKAN_STATUS_TOKEN>` unlocks both in full; `AKAN_LOG_STREAM_TOKEN` works too, and a token containing whitespace unlocks nothing. Both answers are `cache-control: no-store`; `/_akan/app/info` and `/_akan/bench/ping` stay public. Detail stays open wherever `AKAN_PUBLIC_ENV` is `local`, and `akan build` bakes in the workspace's own value, so never expose an image built with `local`.
  - **Client address.** `AKAN_TRUSTED_PROXIES` names the proxies whose forwarded headers count. Unset, it is loopback and the private and link-local ranges, as before, and the caller is `X-Real-IP`, else the leftmost `X-Forwarded-For` entry. Set to a list of addresses or CIDRs, `private`, or `none` (loopback alone), it replaces those ranges: `X-Forwarded-For` is walked from the right past every trusted hop, and `X-Real-IP` counts only when `X-Forwarded-For` is absent or its nearest entry is no address. `*` alone trusts every peer; beside other entries it is ignored with a warning, as 3.1.0 ignored it. A forwarded value counts only when it is an IP address, and `Ip`, `context.getClientIp()` and the websocket address report it in one spelling, with no port or IPv6 zone and an IPv4-mapped IPv6 address as IPv4: `IpLiteral.parse(text)` from `akanjs/common` gives an address your code stores or compares the same spelling. The gateway and a solo server take `X-Forwarded-Host`, `-Proto` and `-Port` only from a trusted proxy. We recommend listing your load balancer's and ingress controller's own addresses: `private` lets any peer at a private address, such as a pod or a VPN user, name any caller, so pair it with a NetworkPolicy that admits only the ingress.
  - **In-page agent requests.** The browser writes a `runAgentTurn` request's instructions, tools and transcript, so a caller past `setAgentAccess` could send a hand-built turn and use the app's LLM key as a plain LLM. `option.setAgentRequestPolicy((request, { account, ip }) => request)` sees each turn after the access guard and before the quota hook and the model, with tool names as the page published them, and returns the request to send — a server-fixed lead to the instructions, a tool allowlist, caps, a per-turn `model` — or throws an `Err` to refuse it (`agent.error.requestRefused` is new) before any stream opens. Compaction turns pass through it too, with no tools and the summarizer's instructions. Attachments, references and tool results are folded into the prompt after the policy runs, so a size cap counts them itself. Without a policy nothing changes.
  - **CLI sign-in.** `akan login` prints a code such as `BCDF-GHJK` beside the sign-in URL: type it on the sign-in page to approve, and never type a code that did not come from your own terminal. The URL and its QR code carry only a login id, `RemoteAuthCode.loginIdOf(deviceCode)` from `akanjs/common`; the device code the CLI polls with is never in the link, so neither the code nor the session can be taken from it. A cloud serving `/remoteAuth` itself asks for the code: it accepts a poll only by a device code in the UUID form the CLI mints, registers a short-lived pending login under `loginIdOf` it, rate-limits that anonymous poll, approves only when `RemoteAuthCode.matches(deviceCode, typed)` holds, expires the login after three wrong codes, and hands the session out once. A cloud that does not still signs the CLI in, without the code.

  **Upgrade notes**
  - **Sessions.** Every visitor of a server-rendered page signs in once more; a CSR bundle keeps the token it stored until its `libs/shared` refresh fails. Native apps keep `jwt:<appName>` in secure storage and stay signed in. The `jwt:<appName>` and bare `jwt` cookies and the bare `jwt` secret-storage key are no longer read, and sign-in, sign-out and `initAuth` delete them; code that reads the cookie by a hard-coded name calls `authTokenKey()`. The app shell no longer signs a visitor in from a `?jwt=` query parameter, and `initAuth` no longer writes back a cookie it only read. `cookies()` from `akanjs/fetch` and `getCookie` / `cookies()` from `akanjs/client` read a name sent more than once as unset, percent-decode values, and no longer unwrap `j:` JSON values; the new `cookieJar()` in both returns every occurrence, with `read(name)`, `all(name)` and `readJson(name)`. `setCookie` escapes whitespace, control characters, `;`, `,`, `"`, `\` and a lone `%`, so `getCookie` reads the value back; a `%XX` its caller encoded is written unchanged. `removeCookie` writes `Secure` when it deletes a `__Host-` or `__Secure-` cookie. Deprecated: `parseCookieHeader`, `readAuthToken` (use `readSessionToken(CookieJar.parse(header))`), `cookieHeaderHasAuthToken` and `AppWsData.cookies` (use `jar`).
  - **SSO hosts.** Outside local, SSO accepts only the app's own hosts: the `routes` domains in `akan.config.ts`, `AKAN_SUB_ROUTE_HOSTS`, `<app>-<environment>.<serveDomain>`, the `hostname` option or `HOST_NAME` (`BackendEnv.hostname` now also takes a list, such as the apex and `www`, whose first name is the one links, the issuer and mail use), `AKAN_ALLOWED_HOSTS` (which, once set, also refuses every host it leaves out) and `AppHosts.declare(hosts)` from `akanjs/common`. Declare every host users sign in on before upgrading. A build with `web: false` records no `routes` domains, so list its hosts in `AKAN_ALLOWED_HOSTS`. A sign-in or sign-up left unfinished across the upgrade starts again, and a web session cannot be refreshed past it. `getSsoOrigin`, `NativeSso.publicOrigin` and `shared.error.invalidSsoCallbackMissingOrigin` are removed, and `readRefreshTokenCookie` takes the request.
  - **Proxies.** A proxy at a public address that terminates TLS or rewrites `Host`, such as a CDN, must be in `AKAN_TRUSTED_PROXIES` even where you never set it: otherwise the app reads `http` and the inner host, so MCP OAuth metadata, the SSO `redirect_uri` and absolute URLs come out wrong and browser mutations are refused as cross-site. If you already set the list, a private-range ingress it does not name is no longer trusted (add it), and the caller now comes from the right-hand walk of `X-Forwarded-For`, not `X-Real-IP`, so your proxy must set or append `X-Forwarded-For`.
  - **Status routes.** A metrics scraper or monitor that reads the health or metrics body sends `Authorization: Bearer <AKAN_STATUS_TOKEN>`. Probes that read only the status code — the chart's probes, the desktop shell, `akan` commands — need nothing.
  - **Writes during a render.** `fetch.<mutation>()` or a socket `message` sent while a page renders now throws `base.error.mutationInRender` as the call is made, before anything is sent, so a `.catch()` on its promise does not swallow it. On the server that covers a route's `.render()`, `.guard()`, `.head()` and `.loading()`, a layout's `.notFound()` and `.error()`, any component rendered inside them, and the page behind a `.prompt()`; in a CSR bundle, a route stage's synchronous part. Move the write to a user action, or pass `{ duringRender: true }` as the call's option (`fetch.prepareSession(id, { duringRender: true })`) only for a write harmless to repeat and safe for anyone following a link to trigger; an OAuth callback page that completes a connection needs it and must check that its `state` was issued to the signed-in user. `.app()` loads still refuse every mutation. `akan quality` reports these calls as `akan.ssr.render-mutation`, reading a route file's stages and the functions it calls in that file.
  - **Boot checks.** An app now fails to boot where 3.1.0 served one of two declarations and dropped the other; rename one side of each pair the error names.
    - One refName with two shapes: scalar fields, enum values, or a model declared under a lib's refName without building on the lib's model (extending through `lib/__lib/lib.constant.ts` stays legal). A field's `secret`, `hidden` or `visual` kind is part of its shape. Likely hits: an app enum or scalar sharing a `libs/shared` name with other values, and an app model that leaves out one of the lib model's layers. Libs disabled with `disableLibs` are not checked, and a lib's own `agentTurn` scalar with other fields is refused, naming `akanjs` as the other owner. When a lib and the app both declare a refName, the app's declaration now wins in every registry.
    - One `fetch.*` name claimed twice (`[DI:fetch]`): a mounted generated endpoint, a slice's `xListInY` / `initXInY`, or a custom query, mutation, pubsub or message; and a pubsub and a message sharing a name (`[DI:socket]`). A native or desktop build already shipped still calls the old name.
    - Two internal jobs of one kind under one name (`[DI:internal]`): two `initialize`, two `destroy`, two `process`, or two of `cron`, `interval` and `timeout`. Renaming a `process` job moves it to a new queue, so drain the old one first; renaming a cron or interval starts a new lease.
  - **Service methods.** `transaction` and `afterCommit` are now methods of every service: rename a service method of either name. A custom `DatabaseAdaptor` implements `afterCommit(fn)`.
  - **WebSocket on first use.** The socket opens at a page's first subscribe or message instead of at load. An app that relied on it being open at load — reading `fetch.ws.connected`, listening for `"connect"`, or expecting a push before it subscribes — adds `.wsConnect(true)` to its root layout.
  - **Dictionaries.** `System.Provider` no longer takes a `dictionary` prop: remove it from a hand-written root layout. `Translator.withDefaultLocale` is removed; the build fills a locale's missing keys from the default locale.
  - **MCP.** An app slice that writes no `mcp` map now inherits every verb its lib's slice took off the shelf, root `mcp: false` included. An app extending a `libs/shared` model whose slice says `mcp: { cru: false }` (such as `admin` or `notification`) stops publishing those generated writes on `/mcp`; write `mcp: { cru: true }` on the app's slice to publish them again. HTTP is unchanged.
  - **Slices on the client.** An app's slice that extends a lib's replaces the lib's guards, `mcp`, person-only and `crud` maps whole on the client too, as the server mounts them. A verb the app sets to `None` no longer gets a client handler, so `fetch.createX` for it is undefined instead of answering 403.
  - **Library sort keys.** An app filter built from a library's filter carries the library's sort keys in its type, so an app dictionary that does not spread the library's dictionaries into `modelDictionary(...)` translates them in `.sort()`.
  - **Pubsub `null`.** Publishing `null` or `undefined` to a pubsub that is not `{ nullable: true }` throws an error naming the pubsub.
  - **Compression.** HTML, RSC and other text responses compressed as they stream carry no `Content-Length`, and a strong `ETag` on one becomes weak. `AKAN_HTTP_COMPRESS=0` still turns compression off.
  - **Desktop updates.** Install matching `akanjs` and `@akanjs/cli` (native build API 0.13.0). A self-hosted feed must serve `<os>-<arch>/<channel>/app.json`. Renaming a native target cuts its installed desktop apps off updates. Before you revoke a key or sign with a spare, publish a release signed with the first key, so apps built with 3.1.0 move to a 3.1.1 binary. `native.updates.publicKeys` refuses a non-canonical or small-order Ed25519 key, which would verify signatures nobody made: replace it with one `akan update-keygen` prints. A desktop app now updates itself by default; set `native.updates.automatic: false` to keep checking, downloading and applying in the app's own `updates` calls.
  - **`@akanjs/devkit`.** `CloudApi.getRemoteAuthToken` and `CloudApi.getRemoteSelf` throw on a failed request and give up after 20 seconds; `null` now means only "not approved yet" and "no sign-in from this session". `uploadRelease`, an unused helper importable only as `@akanjs/devkit/uploadRelease`, is removed. The native build types come from `akanjs/native/api` and `akanjs/native/config`, not the unpublished `@akanjs/native/api`.
  - **Workspaces.** An existing workspace adds `@akanjs/cli` at its `akanjs` version (`bun add -d @akanjs/cli@<version>`), so `bunx akan` runs Akan's CLI and not the unrelated npm package `akan`. A `local/` folder an earlier version left inside an app or library is no longer written; delete it.
  - **Lint gates.** `akan lint` now fails in an app or library that already breaks the size and write rules under **New**, until `akan quality baseline` records what is there: run it once and commit the `akan.baseline.json` files it writes. A CI job that runs `akan lint` needs the default branch's history (`actions/checkout` with `fetch-depth: 0`); in a shallow clone the gate fails rather than pass unchecked. A literal list limit above 500 (`no-oversized-list-limit`) is a lint error the baseline does not record, so lower it. `akan typecheck` now also checks an app's `script/` files, which nothing imports.
  - **Agent guide.** Run `akan agent install` and commit what it writes: `AGENTS.md`, the scoped `AGENTS.md` files, `.claude/rules/akan/`, `.claude/skills/akan-*`, `.agents/skills/akan-*` and `.cursor/rules/akan-*.mdc`. Your `CLAUDE.md` and `.cursor/rules/akan.mdc` pointers are kept. Nothing reads `docs/AI-DEVELOPMENT.md` or `docs/GENERATED.md` anymore, so a workspace created before this release can delete them; `akan doctor` reports them.

  **New**
  - **Navigation guards.** `router.addNavigationGuard(guard)` keeps a page with unsaved work. `guard({ kind, from, to })` is asked before every in-app move — `push`, `replace`, `back`, a `Link`, a deep link, the browser's back and forward, a native back button or swipe, and the in-page agent's `navigate` and `goBack` — and returns the function that removes it. `useNavigationGuard(guard)` from `akanjs/webkit` registers one for the page that is on screen. Answering `false`, throwing or rejecting keeps the page, and `router.navigation()`, which now also follows `back()`, rejects with `NavigationRefused`. A refused browser back or forward is undone before the page redraws, and an async guard that later allows it replays the move. Guards answer one at a time, and a move started while one decides is refused. Redirects, `notFound()`, `setLang` and moves off the origin are not asked; a closing tab is `beforeunload`'s.
  - **Transactions.** Every service has `this.transaction(fn)` and `this.afterCommit(fn)`. `transaction` runs `fn` as one database transaction over every model and returns its value, typed; when `fn` throws it rolls back and rethrows that error. A transaction opened inside another joins it with no savepoint, so what the inner one wrote before throwing still commits if the outer catches the error. On Postgres a failed statement aborts the whole transaction even when caught, so `transaction` rolls back and rethrows it. On SQLite it holds the database's only write lock, so keep `fn` short and never wait on the network inside it. `afterCommit(fn)` runs `fn` after the commit and before `transaction` resolves, never after a rollback, and at once outside a transaction; a callback that throws is logged, not thrown. Cache, `memory`, outside calls and `listenPost` listeners, live sync included, are not part of the transaction: the listeners run after the commit. A task the transaction started without awaiting never joins it once it has ended. `@Transaction()` from `akanjs/server` is deprecated in favour of `this.transaction`.
  - **Writes that keep `updatedAt`.** `{ touch: false }` leaves `updatedAt` as stored, so bookkeeping such as a lease heartbeat or a mirrored snapshot no longer reads as an edit in `updatedAt` periods and sorts. Query-level writes take it in their options (`updateOne`, `updateMany`, `updateById`) or as `.set(update, { touch: false })` on the generated `update<Filter>` / `updateOne<Filter>`, and run no hooks, as before. The document path takes it as `doc.save({ touch: false })`, `pickAndWrite(id, data, { touch: false })` and `pickOneAndWrite(query, data, { touch: false })`, with save hooks and live sync running as usual.
  - **Conditional `upsertById`.** `upsertById(data, { where })` writes over a stored row only when that row matches `where`, and never over a removed row unless `withRemoved: true` is passed too; an id no row holds is inserted. It is one statement on SQLite and Postgres, so a writer whose lease lapsed cannot land over a newer row, or bring back a removed one, between its check and its write. With `where` it answers `updateOne`'s result: `modifiedCount` is 0 when the stored row did not match, and `upsertedId` is set when it inserted. `where: {}` writes over any live row and refuses a removed one. Without `where`, `upsertById` writes as before.
  - **Env transform.** `option.transformEnv(fn)` in a lib's or app's `lib/option.ts` rewrites the server env once, as the server is built and before any option, lib or `env(...)` injection reads it. It runs in every replica, in `bun main.js ops …` and in the test server; each lib's transform runs in mount order and the app's last, each given what the one before returned. `fn` gets a copy, so code that imports the env module itself still reads its values.
  - **MCP curation and tests.** `option.setMcp()` takes `excludeSignals` and `excludeEndpoints`, which keep a whole signal or single entries, generated ones included, off `/mcp`'s `tools/list`, `tools/call` and views while HTTP still serves them. The lists from every lib and the app add up. The boot log reports each exclusion and warns about a name that matches nothing served. `akanjs/test` exports `getServedMcpCatalogue({ as, ui })`, the tools and prompts the running test server's `/mcp` lists a guest or a test agent's account across every page, with `findTool`, `undescribed` and `listingCost`; `ui: true` gives the listing of a client that draws MCP Apps views. `TestServer#servedMcpCatalogue` does the same for a server you start.
  - **In-page agent.** The agent is told that `navigate` and `goBack` replace the screen's tools, which arrive on its next turn, so a navigation ends the turn. An unknown tool name is answered with the tools listed now, noting when the screen changed under the call. `navigate` reports where a redirect or the not-found page actually took it, and answers a path with no route with the paths the screen links to. `OpenaiLlm` with `host` set to `https://api.openai.com/v1` keeps image input, as with no host, and `OpenaiLlm.acceptsOf(llmOption)` lets an app's own chat-completions adaptor claim the same.
  - **Faster pages.** Server-rendered HTML and RSC flight responses are compressed with brotli, or gzip for a client that takes only gzip, as they stream; the shell still reaches the browser before the render ends, and a disconnect still cancels the render. The akanjs.com home page drops from 444 KB to about 48 KB. Behind the gateway each replica compresses for the client's `Accept-Encoding`, and the gateway relays its bytes. Text responses from the web routes — `public/` files without a `.br`/`.gz` sidecar, `robots.txt`, `sitemap.xml`, the CSR shell — are compressed the same way, and a page in the HTML result cache keeps its compressed bytes, which `AKAN_HTML_RESULT_CACHE_MAX_BYTES` now counts. Every compressible response varies on `Accept-Encoding`, compressed or not. A page no longer carries its locale's dictionary in the RSC flight: a build writes one immutable module per locale, `/_akan/dict/<lang>-<hash>.js`, which the page preloads and a navigation into another locale loads before it commits. `akanjs/common` and `tailwind-merge` load once from the import map, recipes build on `tailwind-variants/lite`, and a server-rendered page no longer loads react-spring or the native plugins. A font in `rootLayout().fonts([...])` takes `preload: false`, loading when text first uses it. A `public/` file is served with `stale-while-revalidate=86400` beside its 5-minute `max-age`.
  - **UI exports.** `akanjs/ui` exports `SelectLanguage`, `ThemeToggle` and `DevModeToggle` by name; import them that way in a `"use client"` file, where `System.ThemeToggle` bundles the whole app shell. `akanjs/client` exports `isNativeApp`, `isNativeShell`, `nativePlatform`, `desktopPlatform` and `openExternalUrl`. `fetch.instance.connectOnUse()` is the socket's new default mode.
  - **View modal in the URL.** `Data.ListContainer` and `Model.AdminPanel` take `viewInUrl`, which keeps the open view modal in the URL as `?action=view&modelId=<id>` beside the page's other params: a link carrying them opens that record whether or not the loaded page lists it, a link to another record replaces the open one, and an id that fails to load closes the modal and drops them. They also take `renderViewTitle`, the view's own title (`false` drops its title bar). The view's bottom bar carries the record's `actions` other than "view", with labels: "edit" opens the edit form and goes back to the view when it closes or saves, "remove" asks the row's confirm and then closes the view, and a function form is asked with the record and its place on the loaded page (-1 when unlisted); `viewActions={false}` turns the bar off. The container draws one view modal, not one per row. `Model.ViewModal` draws a title bar only when given `renderTitle` and an action bar only when `renderAction` answers something other than `null`, and without an `id` opens for whichever record `view<Model>` loads. `Data.Item` cards are more compact.
  - **Desktop updates, protocol v2.** Desktop apps built with 3.1.1 read `<url>/<os>-<arch>/<channel>/app.json`, the signed envelope phones read: they trust every key of `native.updates.publicKeys` except `revokedKeys`, apply the revocations a release carries, and take only releases made for their own native target. `akan publish-update --revoke` and `--reset-sequence` work for desktop releases. For apps built with 3.1.0, `publish-update` still writes `<channel>.json` and `.sig` when the first key signs, and warns when a release is invisible to them.
  - **Desktop apps update themselves.** About 30 seconds after it starts and every hour after that, a desktop app looks for a release on its channel and downloads it in the background. As the app quits, the download moves into place without a relaunch, and the next launch runs it on trial, so a release that fails still rolls back. A quit while a release is on trial installs nothing, a debug build never updates itself, and on Windows and Linux only one running copy of an app without single-instance updates itself. `native.updates.automatic: false`, or a target's `updates.automatic`, leaves it all to the app's own `updates` calls. `updates.download()` called while a download runs, the background one included, now answers with that download instead of rejecting with `CANCELLED`.
  - **`akan push-update --platform desktop`** (or `macos`, `windows`, `linux`, with `--arch arm64|x64`) uploads to the Akan Cloud project the release `publish-update` last signed, unchanged: the envelope, the archive and the patches it names, the old pair when it is the same release, and a `release.json` naming the CLI version, the build time and the app's signer (the macOS Team ID, the Windows Authenticode subject, or none). The envelope must verify against the target's keys. The command prints whether the project published, staged or rejected the release, and the URL installed apps read. A desktop release can be up to 1 GiB.
  - **Desktop secrets.** A desktop app's carried server keeps a secret the user gives it, such as their own API key, with `NativeSecret.set(key, value)`, `get(key)` and `remove(key)` from `akanjs/server`, which ask the shell that started it. The shell keeps them encrypted in the server's data folder, with the key in the macOS Keychain, the Windows Credential Manager or the Linux Secret Service, under a store of the server's own (a debug build has its own), apart from the page's `secretStorage`, so no page script reads them. On macOS without a Team ID, any program of the same user can read that key through `security`. A read during the server's boot waits for the window, so read a secret when a request needs it. Anywhere but a carried server, `NativeSecret.available` is false and every call rejects without sending anything.
  - **`akan test <target> [files]`** runs only the comma-separated test files or folders you name, read from the target or the workspace root; it is the way to run one signal test. Outside production, a server or test started inside `apps/<app>` or `libs/<lib>` without `AKAN_RUNTIME_DIR` keeps its sockets and logs in the workspace root's `local/<apps|libs>/<name>/runtime`, where `akan test` and `akan start` put them, and leaves a live dev server's log socket alone.
  - **Locked images.** `akan build` writes a `bun.lock` beside the image's `package.json`, cut down from the workspace's lockfile to what the server needs with every locked version and the root's registry `overrides` and `resolutions` kept, and the generated Dockerfile installs it with `bun install --production --frozen-lockfile`. A workspace without a text `bun.lock` gets a warning and the unlocked install as before; a hand-written `docker` string adds `--frozen-lockfile` itself, and `patchedDependencies` and a pin to a path or a workspace package are not carried.
  - **`akan create-workspace`** puts `@akanjs/cli` in the new workspace's `devDependencies` at its own version, and `akan update` moves it with `akanjs` and `@akanjs/devkit`. `--dir` is resolved against the current directory, so `--dir /abs/path` creates `/abs/path/<name>`.
  - **`akan login`** saves the session as soon as the cloud hands it out and reads the account with retries, so a failed read no longer loses it. Network errors are retried with backoff and reported, a 4xx refusal other than 408 or 429 ends the wait with the cloud's reason, and a session the cloud does not take is cleared with a message to sign in again.
  - **Version mismatch.** When `akan`'s version differs from the workspace's `akanjs`, the warning names a command that fixes it: the same command through the matching CLI (`bunx -p @akanjs/cli@<akanjs version> akan …`, or `bunx akan …` when the workspace pins that CLI), plus `akan update` when the CLI is the newer one. It no longer prints for `akan update`, `akan create-workspace`, `--help` or `--version`.
  - **`akan verify [targets]`** syncs, lints with fixes, typechecks, fast-builds and checks SSR over what git reports as changed, in one run, and prints one header line plus one line per diagnostic, repeats folded, errors first, at most 20 (`--max <n>`, `0` for all). With no target it covers the changed files under `apps/`, `libs/` and `pkgs/`, typechecking a changed library too and a framework package against its own `tsconfig.json`. The build runs only when nothing failed before it. Each code comment added since the last commit is an `akan.comment.added` warning. `--files` replaces the git scope, `--lint-only` and `--no-build` shorten the run, `--format json` prints one JSON line, and it exits 0 on a pass, 1 on a failure and 2 on an unknown target. `akan code` runs it for its `akan_verify` tool and end-of-turn check, so a typecheck error now reaches the model, and `akan workflow apply` and MCP `run_validation` validate with it, typecheck and build included.
  - **Agent guide.** `AGENTS.md` keeps only the rules that apply everywhere, under 12 KB instead of about 83 KB, and lists 16 path rules and 16 skills that load only when they apply: Claude Code reads `.claude/rules/akan/<area>.md` and Cursor `.cursor/rules/akan-<area>.mdc` when a matching file is touched, and the procedures sit in `.claude/skills/akan-*` and `.agents/skills/akan-*`, whose `references/` hold the full guidelines. A rule a lint plugin or gate enforces names its check, and the Work Loop checks with `akan verify` and, after a page, UI or runtime change, `akan preview`. `akan agent install` gains the targets `rules`, `skills` and `hooks`, and `--check` writes nothing, lists the files install would create, change or remove, and exits 1 if there are any; it ignores the version stamp, so it fits a CI step. A generated file carries `<!-- akan:generated -->`: a file without it is yours, never removed and overwritten only with `--force`, and generated files a newer CLI no longer produces are removed. `akan doctor` warns with `agent-guide-oversized` when `AGENTS.md` plus the largest app or library `AGENTS.md` pass 80 % of the 32 KiB Codex reads, and with `agent-guide-leftover` for the old `docs/` guides. A new workspace's `.gitignore` keeps `.claude/settings.local.json`, `.claude/worktrees/` and `.claude/scheduled_tasks.lock` out of git. The `workspaceOnboarding` guideline is removed.
  - **Claude Code hooks.** `akan agent install hooks` adds opt-in hooks to `.claude/settings.json`, keeping every other hook there: an edit to a generated file is refused with a pointer to its source, an edited file is linted with fixes and a remaining error sent back, and before the session stops what it edited is checked with `akan verify`, a failure or an added comment sent back once. `all` never installs them.
  - **`akan preview <app> [paths]`** opens each page in a headless browser and prints one verdict line per page (`ok`, `warn` or `FAIL`) with its status, title, load time and where a redirect landed, then its uncaught errors, the server errors logged while it loaded, console errors and warnings, and layout problems; it exits 1 when a page failed. A page fails on a 4xx or 5xx, an empty body, the server's error page, the dev build overlay, an uncaught or console error, a server error or a timeout, and warns on a console warning, a page wider than the viewport, text the colour of its background or a dropped daisyUI colour class. It reuses this checkout's dev server on the app's port, or starts `akan start <app>` and stops it afterwards (`--keep` leaves it running; its output goes to `local/apps/<app>/runtime/preview/server.log`). Paths are comma-separated, a path without a locale gets the default one, and `--changed` adds the pages uncommitted page and layout changes reach, `/` when no route changed, at most 8. `--csr` boots each page as a native app does, `--desktop` uses 1280×800 instead of 390×844, `--screenshot` saves a PNG, `--timeout` defaults to 60 seconds and `--format json` prints the full report. The engine is Bun.WebView: WebKit on macOS, so nothing is downloaded, and an installed Chrome or Chromium elsewhere (`--engine`). `@akanjs/devkit/preview` exports `PreviewView` and `PreviewChrome`, and the `akan code` preview check now reports console warnings too.
  - **Client errors in the dev log.** In `akan start`, every page the dev server serves, in a browser, a CSR boot or a native shell, reports its uncaught errors and unhandled rejections, logged as `ClientReport` error records naming the page, its boot and a native shell's platform and target, so `akan logs` and the dev terminal show them. A page reports at most 50, with control characters stripped.
  - **`akan context --app <app>`** lists the app's routes: path, file, search keys, and whether a guard applies, its own or a layout's. Past 60 routes the largest folders fold into one line each; `--format json` lists every route.
  - **Size and write gates.** For an app or library, `akan lint` fails on what no check caught before, and each failure names its rule and, where one exists, the `akan workflow plan …` command that builds the right shape:
    - **Size** (`akan.size.file`, `akan.size.component`): a `Zone`, `Util`, `Template`, `Unit`, `View`, `*.store.ts`, or `ui/` / `webkit/` file over 400 lines; a service or document over 500; an abstract over 300; a component or hook over 250.
    - **Store reach** (`akan.component.store-access`): a component or hook reaching `st` more than 16 times, form setters aside.
    - **Where a write starts** (`akan.write.placement`): a `fetch.<mutation>` outside a `*.store.ts`, or a writing `st.do.*` in `ui/` or `webkit/`, which take the write as a prop or hook argument instead.
    - **Chained writes** (`akan.store.multi-write`, `akan.store.root-write-chain`, `akan.component.write-chain`): two or more writes, or one per item in a loop or a `map`, sent by one store action, store `static` or component or hook handler, directly, through a sibling action or through another store via `RootStore`. Exclusive paths count apart, and a retry or a poll counts its write once.
    - **Per-item service calls** (`akan.service.call-in-loop`): a service method an `endpoint` or `slice` reaches that calls a service, a model or a generated query once per item. `internal` jobs, counted loops and a `get<Model>` / `load<Model>` in a `map` callback, which the DataLoader batches, are spared.
  - **Baselines.** `akan quality baseline` writes an `akan.baseline.json` at each app or library root that needs one, recording each breach under its rule with what was measured (`--force` rewrites one). After that `akan lint` fails only on what grows or is new, and lowers an entry as its code shrinks. It refuses a baseline that adds or raises an entry against its copy at the default branch's fork point, and with `--no-fix` one above what the code measures. A size, store-reach or per-item entry may be added or raised when its key carries a `reasons` line; the write rules take no exceptions. `akan quality scan` counts each app's adopted debt and reasoned exceptions (`akan.baseline.exceptions`), and `libs/shared` and `libs/util` ship their own baselines.
  - **Write-path workflows.** `akan workflow plan add-mutation` builds a whole write path in one apply: the document chain method, the service method, the mutation, a one-line store action, the dictionary entry and signal test stubs. `--guard` is required and checked against the guards the target reaches, `None` refused, and a name another reachable module claims is refused as the server would refuse it at boot. `--with <ref>.<method>` runs other writes inside the mutation's `this.transaction()`, `--after <ref>.<method>` runs side effects in `this.afterCommit()`, and either is refused when the workflow cannot supply its arguments. Under a guard that only checks sign-in, the service method gets a `TODO` for the acting user's right to the record and the tests a refusal to fill in; a `Public` mutation gets a rate limit. `akan workflow plan create-interaction` creates a `webkit/use<X>.tsx` hook over a pure `common/<x>.ts` class and its test, for drag, selection, keyboard and layout logic that would otherwise grow inside a component.
  - **Lists past 500 rows.** A client list asked for more than 500 rows is still served 500, and the server now logs it once per list. The lint rule `no-oversized-list-limit` fails on a literal limit above 500 in `fetch.<model>List<Suffix>(…, skip, limit)`, in `{ limit }` passed to `fetch.init…`, `st.do.init…` or `st.do.refresh…`, and in `st.do.setLimitOf…`. A store list asked for more than 500 reads `hasMoreOf…` as true after a full 500, so `loadMoreOf…` fetches the rest instead of stopping.
  - **`akan quality scan`** also warns about a `lib/` module or `ui/` entry whose comments pass 1 % of its lines once it holds five (`akan.comment.density`), a `// deprecated` comment that should be a `/** @deprecated */` tag (`akan.comment.deprecated-marker`), an export in an app's `common/`, `webkit/`, `srvkit/` or `ui/` that only tests use (`akan.global.test-only-export`), and a `*Kind` / `*Type` / `*Mode` enum value compared in three or more files outside its module (`akan.global.kind-branch`).

  **Fixes**
  - `save()` on a document of a model with a `field.secret` field, or one read with a `select`, writes only the fields it changed, as for any other document, and after `refresh()` too. It wrote back every field the document held, undoing what another write changed in between, such as a counter's increment or a status move. A field the read left out is written only when you set it. Outside production, saving a document that was never read, which still writes every field it holds, logs a warning once per model.
  - A pubsub publishes `0`, `false` and `""`, which it dropped with `Failed to serialize data`; a `{ nullable: true }` pubsub (or one returning `Any`) delivers `null`, and publishing `undefined` to it delivers `null`.
  - An endpoint's answer keeps the `""` a nullable `String` field holds, so a field declared `field(String, { default: "" })`, in a model or an embedded scalar, reaches the client as `""` rather than `null`. An argument or input left `""` is still sent as not given.
  - A `router.push`, `router.replace` or `router.enterDeepLink` called before the router is initialized, as from a page's mount effect, waits for it instead of throwing `Router is not initialized`.
  - `fetch.ws` listeners on `"connect"` and `"disconnect"` fire. The `.reconnect()` overlay runs only where `AKAN_PUBLIC_ENV` is `local`.
  - In the browser, a Korean `RecentTime` or `dayjs().locale("ko")` no longer falls back to English after hydration.
  - A server-rendered page's client components read their own request's locale and path while other requests render, and an `x-locale` header counts only when it names one of the app's locales.
  - `usePageLocation()` on an SSR page reads the URL's query, so `?filter=` links, the dashboard's selected tile and `viewInUrl` see it. It read none there: the SSR page wrapper carried no search params and never followed a shallow replace. The server render now reads the request's query and the base store starts from the address bar, so the first browser render matches it; the pathname stays the one the page was rendered for.
  - A HEAD request to a page, or a request the page redirects after its render has started, no longer logs `[SSR] render failed`. The status and `Location` it answers are unchanged.
  - The built-in 404 page hydrates without a hydration error in an app whose root layout sets `.theme("dark")` or `.theme("light")`, which put a `data-theme` on `<html>` the 404 document never named.
  - The `Clipboard` button from `akanjs/ui` has an accessible name, `base.copy`.
  - A toast shown with a `duration` of 0 or less, such as `msg.loading(key, { key, duration: 0 })`, stays until a toast with its `key` replaces it or the user closes it. It disappeared at once.
  - In `Data.ListContainer` and `Model.AdminPanel`, editing a record the loaded page does not list opens the edit form, where it opened nothing. A dialog whose title or action slot goes away no longer keeps showing the last one.
  - A streamed API response is no longer buffered whole before it is sent: from the producer's first pause it streams out compressed. A body complete when the handler returns is compressed with its length as before, and a stream that passes 4 MiB before its first pause is sent uncompressed. `application/wasm` is compressible, and a `.br`/`.gz` sidecar beside a `.wasm` in `public/` is served.
  - A plain GET on the websocket path answers `426 Upgrade Required` instead of `500`, at the gateway too, so a crawler or an uptime probe no longer counts as a server failure.
  - A fetch client created after another in the same process, such as a lib's on the server, finds the endpoints the earlier one registered.
  - A service declared with `serve(..., { serverMode })` is enabled or not by the `SERVER_MODE` in effect when the server boots, not when its module is imported.
  - A desktop app whose carried server gives up during a trial before the window opens quits into the previous release instead of waiting behind the alert, and until it restarts it offers, downloads and applies nothing, so it can no longer move the rolled-back release back. A rollback whose file moves failed keeps the release it moves back, and the tries it counted, for the next start. An app is never offered the release it was built from.
  - A macOS desktop app no longer takes minutes to download an update while its window is hidden or covered: `download()` holds an App Nap activity until it ends, through the shell's new `activity.begin` / `activity.end` ops, which still allow idle system sleep.
  - In `akan code`, a sub-agent started by `task` runs on the model the session is on, the one `--model` or `/model` chose, with that model's `models.json` entry. It ran on `deepseek/deepseek-flash` whenever DeepSeek had a key.
  - `akan push-update` exits 2 when the project rejects a release or refuses it with a `release.error.*` key, for phone packs too, and every 400 refusal prints the data it carries.
  - A workspace that typechecks code reaching `@akanjs/devkit/akanConfig`, `/pipeline` or `/mobile` no longer fails with `Cannot find module '@akanjs/native/api'`.
  - `akan lint`, `akan typecheck` and every sync that formats generated files run where only Bun is installed, and `akan lint <app>` passes for an app whose libs carry env modules.
  - A new app's `tsconfig.json` no longer names the Next.js TS plugin or `.next/types`, a new workspace's `bunfig.toml` no longer loads `bun-plugin-tailwind`, and `akan doctor` warns (`config-leftover`) about those lines in an existing workspace.
  - When a desktop app quits and its carried server outlasts the grace, the shell waits for the killed server to exit, so on Windows the server's files are no longer still locked after the quit.
  - On Windows, `akan verify-dist-package` names a dist file with `/` and leaves out its `node_modules`, as on macOS and Linux.
  - In `akan start`, a tab's hot-update socket connects through the dev gateway again. Under Bun 1.4.4 the replica refused it, so a save no longer reached an open tab.
  - A desktop or iOS build no longer stops when the file `android.googleServices` names is missing. Only an Android build reads it, and that build still stops without it.
  - On macOS, `akan start` measures the dev builder against `AKAN_BUILDER_MAX_RSS_MB` by the memory it holds, as the builder reports it. Pages it already freed no longer count, so a builder that gave memory back is no longer replaced, and a fresh one no longer makes a low ceiling look unmeetable.
  - A workspace, app, library, package, module, service, scalar, CRUD page or migration the CLI creates is written as Biome prints it, as are the `.mcp.json` and `.cursor/mcp.json` that `akan mcp-install` writes, so the first `akan lint` no longer rewrites files nobody has touched.
  - A new app in a workspace created with `--libs true` imports `Auth` from `@libs/shared/ui`. Its root layout imported `@shared/ui`, a name nothing in the workspace resolves.
  - `akan workflow apply` of `add-enum-field`, or of `add-field --type enum`, works on the sample `task` module a new workspace ships, where it failed with `primitive-post-edit-dictionary-verify-failed` and wrote nothing: the enum block landed inside the dictionary's header comment. `akan workflow plan add-field` takes `--surfaces template,unit` and `--include-in-light`, the inputs `akan workflow explain add-field` lists, and explain prints each camelCase input's flag beside it.

- Updated dependencies [39d5902]
  - akanjs@3.1.1

## 3.1.0

### Minor Changes

- ce817b6: A module's `serve(ref, { operationMode: ["edge"] }, …)` mounts only in the operation modes it lists, and `modules: ["@edge"]` / `AKAN_MODULES=@edge` names every module that lists edge; a selection now also mounts the targets of its modules' relation fields. `native.desktop.server` takes `{ profile, modules }`: `profile: "edge"` bundles `env/env.server.<env>.edge.ts` in place of the environment's own file, which no longer reaches the computers the app is installed on, and the build refuses a profile file whose secret-named keys hold a value; `akan build <app> --profile edge` does the same for an image. Machine tokens: `MachineToken.issue({ kind, id, version })` signs an Ed25519 JWT with `AKAN_MACHINE_PRIVATE_KEY` (`akan machine-keygen <file>` writes one), a server with that key or `AKAN_MACHINE_PUBLIC_KEY` sets `account.machine` from a verified token on HTTP and websocket calls and strips any other, and `.with(Machine)` reads it.
- ce817b6: `akan build-desktop` and `akan publish-update` sign only with `--sign` and notarize only with `--notarize` (as does `akan-native build` / `update publish`): `AKAN_NATIVE_MACOS_*` and `AKAN_NATIVE_WINDOWS_*` name the identity and no longer decide to use it, and a build that finds them set without the flag says it is unsigned. A release build or `publish-update` of an app that carries its server, signed or not, first searches that server for every secret value of the workspace's server env files and refuses it with the file and key paths, and an env file it cannot evaluate stops the release; one line then names the identity and the service a signed app goes to. The SSR route bundle now takes the server env plugin too, so a build carries only its own environment's app env there and a profile build swaps the libs' env defaults in it as it does in the backend. `akan publish-update --arch arm64|x64` publishes a desktop release for another CPU into that CPU's feed folder.

  Upgrade note: signing and notarizing are opt-in. A CI that only sets `AKAN_NATIVE_MACOS_*` or `AKAN_NATIVE_WINDOWS_*` now builds and publishes unsigned macOS and Windows apps, after a line saying those variables went unused and a warning that the app is not signed, and an installed signed app refuses such an update. Add `--sign true` to `akan build-desktop` and `akan publish-update`, and `--notarize true` for macOS, to sign and notarize as before.

- ce817b6: The `external-view` native plugin (`akanjs/client/native/external-view`) shows a third-party page first-party over a desktop window: a browser profile of its own, navigation held to the origins it was opened for, an init script for the top document, `evaluate`, a trusted `sendKey`, `capture` of its content, `setMuted`, `clearData`, autoplay with sound by default, and `load` / `loadFailed` / `gone` (it reloads, and is rebuilt when its browser process ends, counting `restarts`) / `consoleMessage` (warn and up by default, with source and line, rate-capped) events — every method on Windows, most on macOS 14+. The `window` plugin adds `placeOnDisplay({ display | index, bounds, unit: "logical" | "physical", fullscreen })`, `setDecorations`, `setCursorVisible`, `setMinSize` and `create({ frameless })`, and `native.desktop.window.frameless` opens the main window without a frame. `AkanServer.start({ schedules: false })` runs no internal.
- 17aa243: `akan build` writes one single-file view per `.app()` to `mcp-apps/<name>.html`, beside `csr/`. The server reads it for that app's `ui://<app>/apps/<name>` resource. `akan start` writes the views to `.akan/artifact/mcp-apps/` when a host first reads one, and again after a save, without rebuilding the CSR bundle.
  - **What a view bundles.** The view bundles the app's page with its `.render()`, `.head()`, `.loading()` and `.guard()` replaced by functions that draw nothing. It therefore carries only the modules the page's `.app()` loads reach.
  - **Its root layout.** The view sits under the root layout that renders `System.Provider`. That layout's `McpAppRoot` gives it the theme, fonts and providers, and the `_overrides.tsx` over the page re-skin it as they do the page: one on the root layout's folder, or on a folder above it that holds no layout of its own, wraps that layout as it does on the web, so it also reaches the toasts and approvals the layout draws. A synced lib page, linked under `page/(libs)`, is trimmed like any other.
  - **Size.** A host loads one file, so a view inlines every module its loads reach, a `lazy(() => import(…))` included. The view build marks each `const X = lazy(…)` pure, so one that nothing renders — a barrel's, the page's own that only its `.render()` drew, or one an `_overrides.tsx` manifest's import brings in — is dropped with the module it imports. A `lazy()` called anywhere else stays.
  - **Names.** An `.app()` name must be a string literal that matches `^[A-Za-z0-9_-]{1,64}$`, on a chain written as the `export default` expression itself; a chain bound to a name and exported as `export default x` or `export { x as default }` fails the build. Two pages that declare one name fail the build, and so do two names that differ only in case, whose files would collide on a case-insensitive disk.
  - **Rebuilds.** Views are built aside and moved into place one file at a time, so a host that reads a view while `akan start` rebuilds them gets the previous view or the new one. A file the bundler emits beside a view reaches no host, so it is dropped with a warning.
  - A desktop server stage carries `mcp-apps/`. The font pruner keeps a font that only a view references.

- ce817b6: `akan sync` now refuses a test at the `lib/` root and a module test that is not named after the one module file it covers. A module keeps one suite per role (`chatMessage.signal.test.ts`, `ChatMessage.Zone.test.tsx`), so `chatMessage.trim.signal.test.ts` is refused just like `chatMessage.trim.signal.ts`. `akan quality scan` reports a test at the `lib/` root under `akan.layout.lib-facet-file`. Upgrade note: move a `lib/<model>.signal.test.ts` into `lib/<model>/`, fold every `<model>.<topic>.signal.test.ts` into `<model>.signal.test.ts` as a `describe` block, and move a suite that drives several modules into `srvkit/`, like `libs/shared/srvkit/guards.signal.test.ts`.
- ce817b6: A module's `*.signal.test.ts` / `*.service.test.ts` may import the runtime's `node:*` and `bun:*` modules (`no-import-external-library-in-test.grit`); third-party packages stay refused there.
- ce817b6: Phone web bundle updates move to protocol v2.
  - **Path:** a binary reads only its own native API's manifest, `<url>/<platform>/<channel>/<nativeApi>.json`, so two store generations on one channel each take their own fixes.
  - **Envelope:** that file is one envelope holding the manifest's bytes, the signer's `keyId` and the signature, so a CDN can never pair a new manifest with an old signature.
  - **Keys:** `native.updates.publicKeys` lists 1 to 3 trusted keys, the online signing key first. `publicKey` stays as the one-key form.
  - **Revocation:** a manifest can carry `revokeKeys`, plus `resetSequence` to recover from a polluted sequence. A key may revoke only keys listed before it, and a revocation is kept for good on the device.
  - **Publishing:** `akan-native update publish` carries the channel's revocations forward into each new envelope and refuses to sign with a key they revoke, so a routine publish never undoes a revocation.
  - **Store build:** `bundle.json` records the binary's update URL, key ids and `embeddedSequence`.
  - **Server-side helpers:** `openEnvelope`, `keyIdOf` and `updateDecision` are exported for a server that signs or registers releases.

  Desktop app updates keep protocol v1 and trust the first key.

  Upgrade note: no phone binary that shipped with `updates` reads the new layout. Rebuild the binary before publishing, and point a signer at the new path. `akan pack-update` writes a schema 2 template.

- ce817b6: CLI fixes for the OTA and Akan Cloud commands:
  - **One exit-code rule for the OTA commands.** `akan pack-update --against`, `akan push-update` and `akan register-binary` exit 2 when the pack needs a new store build. `push-update` also exits 2 when the project rejects the release. Any other failure exits 1. Each command's `--help` lists these codes.
  - **Akan Cloud refusals are read from the status and the whole response body**, so a server `Err` key is found wherever it sits in the body. When the server asks a pack commit or binary registration to retry, the CLI waits at least its `Retry-After`, and stops at once if that wait would pass the deadline. A storage PUT that gets a 429 or 503 also waits its `Retry-After`, up to a minute.
  - **Runner prompts fail fast when stdin is not a terminal.** This covers picking a script for `akan script`, installing a database mode's packages, choosing the scp env server, entering a Windows test target, going on past a platform test that did not pass, and confirming a `deploy-akan` publish. Each one used to read the piped input as its answer. Each now fails with what to pass or set instead.
  - **A malformed pipeline secret name is never echoed back** by `akan upload-secret` or `akan remove-secret`. Such a "name" is often a value pasted in the wrong place, and the refusal lands in terminal scrollback and CI logs.
  - **`deploy-akan`** writes each versioned `package.json` with its trailing newline, and so does the CLI dist.
  - **A template's static file** (an image or a font) is kept when the caller passes `overwrite: false`, which text files already did. Before, it was copied over the user's file.

  devkit adds `ExitCodeError` (a command exits with its code) and `assertPromptable(problem, { choices, remedy })` to `@akanjs/devkit/commandDecorators`. `@akanjs/devkit/cloud` gains `CloudHttpError` (status, whole body, headers), `PipelineSecrets` and `CloudUpdates`, and `@akanjs/devkit/mobile` gains `UpdatePackFolder`, the one reader and writer of a pack folder. Cloud `HttpClient` failures are `CloudHttpError`s, with the same message as before.

  Upgrade note: a CI step that answered one of the runner prompts above through stdin now fails. Pass the argument or set the value the error names.

- ce817b6: A phone web bundle release can start revoking an update signing key, and the config keeps the revocation.
  - **Start one:** `akan publish-update --platform ios|android --revoke <keyId,...>` (`akan-native update publish ios|android --revoke <keyId>`, repeatable) revokes keys of `updates.publicKeys`; `--reset-sequence` adds `resetSequence` to that release. `akan update-keygen` prints each key's keyId.
  - **Keep it:** `native.updates.revokedKeys` lists the keyIds every phone release revokes, so a release published from a fresh checkout still revokes them. A release carries `revokedKeys`, the channel's published revocations and `--revoke` together, and warns about a revocation the list does not hold.
  - **New binaries:** a phone build trusts none of the keys `revokedKeys` lists, though `updates.publicKeys` still holds them, so a fresh install never takes a release a revoked key signs. A config whose `revokedKeys` covers every key is refused. A desktop release signed with a revoked first key warns that installed desktop apps keep trusting it until a binary with another first key replaces them.
  - **Refused before the build:** a keyId the key ring does not hold, more than 16 revoked keys, `--reset-sequence` without a revocation, either flag on a desktop release, and a signing key the release revokes or that is listed before a key it revokes. The error names where the revocation came from and the key to sign with (`AKAN_NATIVE_UPDATE_KEY` picks its file).
  - **API:** `publishUpdate` and `checkPublishUpdate` take `revoke` and `resetSequence`, and `checkPublishUpdate` validates the `updates` settings too; `updateKeygen` returns `keyId`. The native build API is 0.12.0.

  Upgrade note: the akan CLI needs native build API 0.12.0, so install matching versions of akanjs and @akanjs/cli; an older one is refused.

- ce817b6: Fixes for over-the-air updates on a phone, plus the upload commands they were missing.
  - **Hung releases:** a release on trial whose page hangs in a script now rolls back while the app runs.
    - The ready timer starts with the page, not when it finishes loading.
    - A page that does not answer gets a fresh renderer: a new web view window on iOS, an ended renderer process on Android.
  - **Downloads:** update downloads ask for `*/*`, so a CDN that injects scripts into HTML responses can't change the signed bytes.
  - **Inlined dictionary:** the dictionary a build inlines into the client bundle is key-sorted, so the same commit gives the same bytes.
  - **`native.devtools: true`:** opens the web inspector of a release build, for an internal test target only.
  - **`akan push-update <app> --platform`:** packs an update and uploads it to the Akan Cloud project, which signs and publishes it.
    - The pack goes straight to the project's storage, so a proxy's request time limit can't cut off a large one. Only the files the pack's manifest lists go up, though a pack folder keeps every earlier pack's files.
    - `--pack <dir>` uploads a folder `akan pack-update` already wrote instead of packing again, so one pack built in CI can be checked, then uploaded as it is.
    - It exits 2 when the pack needs a new store build or the project rejects it, and stops without retrying when the project says the upload was already used.
  - **`akan register-binary <app> --platform --distribution`:** registers the store build `release-*` made, with a pack of the same commit, which goes up and stops the same way. It refuses when the two provide different native APIs.

- ce817b6: `updates.report: { url }` has a phone post what became of each web bundle release, so whoever publishes sees rollback rates.
  - **Events:** downloaded, applied, confirmed, rolled back (timeout, relaunch, hang, failed check at start) and failed (download, file hash, disk, signature, manifest).
  - **When:** at the next launch or return to the foreground, 20 to a request. Events wait until the server takes them, at most 100.
  - **Identity:** a random install id that lasts as long as the install, not a device identifier, and nothing about the user.
  - **Store builds:** `bundle.json` names the address, so a server registering the binary can check it is its own.

- ce817b6: `akan pack-update` records each pack in `<out>/pack.json`: app, target, platform, env, channel, app id and version, native API, web hash, file count and size. With `--against`, the record also carries the compatibility result. A pack that needs a new store build now exits 2 instead of 1, after writing `pack.json` and `compat.json`; any other failure exits 1 and leaves no `pack.json`. The same commit, env and target pack to the same bytes.

  That last guarantee needed an akanjs fix. A library's generated `getSerializedSignal` macro read every signal any other client in the build process had applied, so whether a lib's chunk carried the app's whole registry depended on Bun's transpiler cache. The macro and `FetchClient.from()` now read `ownSerializedSignal`, the signals a client was built with. Merged signals no longer keep keys set to `undefined`. Run `akan sync` to regenerate `lib/sig.ts`.

  Upgrade note: a CI step that took exit 1 from `akan pack-update --against` to mean "needs a new store build" checks for 2 now, since 1 is any other failure. Run `akan sync` once on every app and library, so its generated `lib/sig.ts` reads `ownSerializedSignal`.

- ce817b6: An app's pipeline can ship its native web bundle over the air: `{ use: "ota", targets?, platforms? }` runs after `deploy` in its own `ota` phase, followed by an `after-ota` slot. It is opt-in, so an app without it runs build → docker → deploy as before. By default it packs every native target that declares `native.updates` for both iOS and Android, and a named target without `updates` is a plan error. The plan's step carries `with: { app, targets, platforms }`, and `akanjs/common` exports `pipelineOtaPlatforms` and the `PipelinePlanOtaStep` type. An executor parsing plans with an older `akanjs/common` refuses a plan that holds `ota`.
- 8ba25ec: Data migrations: a change that reshapes stored documents ships a script in `apps/<app>/script/migration/`, which every environment runs the same way.
  - **`akan create-migration <name> <app>`** writes `script/migration/<yyyyMMddHHmm>_<name>.ts`, a default-exported `migration(title)` from `akanjs/server` with empty `.plan()`, `.apply()` and `.verify()` stages, which also takes `.param()`, `.rollback()` and `.config()`. A migration writes only through `table(refName)`, which records every value it changes.
  - **`akan migrate <app> [list|plan|apply|verify|rollback] [id]`** runs them locally, and `bun main.js ops migrate` takes the same arguments in a built image. `plan` prints a `planHash`, and `apply --expect <planHash>` refuses when the data changed since that plan was reviewed. `--json` prints the result as the last line, even when the command line itself is refused; the exit code is 0 on success, 2 when the command, a parameter or the id is wrong, 3 when verify finds problems (an apply's changes stay committed), and 1 otherwise.
  - **Runs are recorded in the app's own database** (`_akan_migration_run`, `_akan_migration_change`) under a lease, so one runs at a time; `db-export` and `db-import` carry them along, and no insight query can read them. `rollback` restores what an apply changed, deletes the rows it inserted or copied, skips a row edited since, and still works once the script is deleted, then with the default undo. `.config({ transaction: false })` commits as it goes, and a failed run is left `partial` to resume.
  - The generated `server.ts` exports a `migrations` manifest of that folder, and the `Err` lint rule leaves `script/migration/**` alone, since an operator reads its messages.

- ce817b6: Apps declare their build pipeline in `akan.config.ts`. `pipeline: { stages, env, after }` in an app's config lists its stages in order — the built-in `{ use: "build" | "docker" | "deploy" }` actions plus shell stages (`{ name, sh | steps }` with `when`, `env`, `secrets`, `timeout`, `retry`, `allowFailure`) — and an app without one runs build → docker → deploy as before. A new workspace-root `akan.config.ts`, typed `WorkspaceConfig`, holds the stages around every app: `pipeline: { before, after, post, env, timeout }`, with `parallel` and `matrix: "apps"` stages. `akan pipeline dry-run | validate | plan` turns both into the plan Akan Cloud runs, locally and without running anything; it exits 0 with a plan, 1 with an envelope of errors and 2 for anything else. `akanjs/common` exports the plan schema and its strict parser (`PipelinePlanSchema`).

  `akan upload-secret <NAME>`, `akan list-secrets` and `akan remove-secret <NAME>` manage write-only pipeline secrets per project, optionally per branch (`--branch debug|develop|main`). A value comes from `--file`, piped stdin or a hidden prompt, never from an argument. A step lists the names it reads in `secrets`. Anyone who can push to the repository can make a step print a secret, as with GitHub Actions secrets.

  Upgrade note: `akan.subspace.ts` is no longer read. Move its content under `subspace` in the workspace-root `akan.config.ts` (`const config: WorkspaceConfig = { subspace: { … } }`). The root config never travels to a subspace.

  Upgrade note: delete `akan.subspace.ts` after moving its content. `akan subspace push` and `akan subspace pull` refuse while it is still at the workspace root, and a push removes any copy of it from the subspace.

- ce817b6: `@akanjs/devkit/subspace` keeps the push and pull flow; its report text moved to `SubspaceReport` (`@akanjs/devkit/subspaceReport`) and its work on a subspace's clone to `SubspaceClone` (`@akanjs/devkit/subspaceClone`).

  Upgrade note: code that imported these from `@akanjs/devkit/subspace` reads them from the new modules:
  - `formatSubspaceStatuses`, `formatSubspacePushResults`, `formatSubspacePullResult`, `formatSubspaceEnvUpload` and `formatSubspaceDiff` are `SubspaceReport.statuses`, `.pushResults`, `.pullResult`, `.envUpload` and `.diff`.
  - `Subspace.anchorFile`, `memberDirs`, `subspaceOwnedDirs`, `secretsMarkers` and `holdDir` are static fields of `SubspaceClone`.
  - `Subspace.workspaceOnlyEntries` is gone; `Subspace.retiredConfigFile` names the file a subspace never receives.

- ce817b6: `akan subspace plan <name>` prints what `akan subspace push` would ship, worked out from the checkout alone — no fetch, no remote, no clone: the apps and the libraries their closure pulls in, the file count, which workspace-root entries are pushed, excluded or left to the subspace's own copy, the root dependencies pruned from its manifest, and anything that would make a push refuse: a dirty working tree, a leftover root `akan.subspace.ts`, a branch outside `pushableBranches`, or a `bun.lock` resolving from a loopback registry, read from `HEAD` (`git show HEAD:bun.lock`) as a push reads it. It exits 1 when any of them is there. `--format json` prints the same as data. `akan subspace push` and `pull` also refuse while a root `akan.subspace.ts` exists.
- ce817b6: `akan typecheck` takes a library too (`akan typecheck <lib>`: its `server.ts`, `client.ts`, `index.ts` and pages), and checks the target's own `*.test.ts` / `*.spec.ts` as well, which nothing imports and Bun runs unchecked; `--tests false` leaves them out, and a build's typecheck phase still does. Each mode keeps its own tsconfig and incremental cache under `.akan/typecheck`. Upgrade note: `akan typecheck` now checks tests and specs by default, so type errors they already had can fail a CI run that passed before; fix them, or pass `--tests false` for the old scope.
- ce817b6: A desktop app's carried server takes `desktop.server: { env, restart, watchdog }`: variables over the image's (secret-named ones and the stage's own refused at build), `restart: "forever"` or a count of crashes before giving up, and a health-route watchdog that restarts a hung server. `desktop.webview2: "standalone"` embeds the whole WebView2 Runtime in the Windows setup. `updates.setChannel({ channel })` moves an installed desktop app to another manifest, and `akan publish-update --upload s3://<bucket>/<prefix>` uploads the release, its manifests last. Fixes: `Model.New` opens under its own `modal`; two `Model.New`s of one model on different slices open only the pressed one's form; the top inset slots clip at a 0 inset and follow iOS's keyboard pan; `Layout.BottomTab` matches tabs by segment with per-tab `exact` and `match`, keeps the badge under `renderTab` and marks the current tab `aria-current="page"`; a multipart mutation's other body args arrive typed as in a JSON body.
- ce817b6: The workspace-root `akan.config.ts` takes `cloud: { host }`, the cloud the CLI uses when a command names no `--host`. This lets a workspace on a self-hosted Akan Cloud skip passing `--host` every time. It applies to login, env, secret, subspace and tunnel commands. The host must be https, or http on this computer.

### Patch Changes

- b1165ba: `AKAN_BUILD_METAFILE=1 akan build <app>` writes the bundler's metafile for each backend entry (`main`, `server`, `rscWorker`, `console`) to `local/build-meta/<app>/<entry>.json`, which says which inputs put how many bytes into which output. Outside `dist/`, so an image never carries it, and off by default, since a server metafile is the size of its module graph.
- bb71ed3: `akan build` bakes into its page and CSR bundles the `AKAN_PUBLIC_REPO_NAME` and `AKAN_PUBLIC_SERVE_DOMAIN` its Dockerfile carries, read from the workspace `.env` as `AKAN_PUBLIC_ENV` already was. A shell that exported a different value used to win in the bundles alone, so a cloud CSR bundle or native app dialed `<app>-<env>.<the shell's domain>` while the image served the `.env`'s. When the `.env` outranks a value the shell exported for one of the three, the build now says which ones and what it used (`AKAN_PUBLIC_ENV` from `--env` excepted).
- 2082ccd: Akan.js now requires Bun 1.4.4: every package's `engines.bun` reads `>=1.4.4`. akan-native's doctor fails on an older Bun and warns on any other, with `bun upgrade --version 1.4.4` as the fix. Before 1.4.4, bun:sqlite counted the rows a full-text index's triggers wrote, so `updateManyByQuery` and `removeManyByQuery` on a model with search fields reported far more `matchedCount` and `modifiedCount` than the documents they changed.

  Upgrade note: 3.0.2 accepted Bun 1.4.0; run `bun upgrade --version 1.4.4` first.

- 8ba25ec: A failed `akan typecheck` or `akan build` prints its diagnostics once, on stderr. The CLI's error handler printed them a second time on stdout, so anything reading both streams got every diagnostic twice.
- ce817b6: CLI fixes:
  - **No prompt on a piped or closed stdin.** A missing argument, option, app, library, package or module fails at once with an error that names it. Before, the prompt read the piped input as its answer and printed it: `echo "$TOKEN" | akan upload-secret` without a NAME echoed the token into the log.
  - **`akan build`** bakes the build's own environment into the route and CSR bundles. That is the root `.env`'s `AKAN_PUBLIC_ENV` (`--env` on a desktop or mobile build): the same environment the server env plugin and the Dockerfile use. A shell `AKAN_PUBLIC_ENV` that named another one used to make SSR throw "env/env.server.<env>.ts is not in this build".
  - **A workspace on an older akanjs.** A workspace whose native API is older than 0.12.0 is refused with "install matching versions of akanjs and @akanjs/cli", instead of crashing on a missing function.

  Upgrade note: a CI step that relied on answering a prompt through stdin now fails fast; pass the argument on the command line.

- ce817b6: Security: a server-side call to another server no longer carries the visitor's session. Server code answering a visitor's request used to send the visitor's `Authorization` header or auth cookie, and their `x-real-ip`, with every call it made, so a `fetch.clone({ origin })` toward another origin handed that server the visitor's token for this one. Now only a call to this server forwards them; a clone toward another origin, any clone of one, and a call given another `{ origin }` send only the client's own `jwt`, the one `fetch.clone({ jwt })` was given. Upgrade note: a server that relied on the forwarded session now receives a signed-out call; give the clone the token it should send (`fetch.clone({ origin, jwt })`).
- ce817b6: `akan` cloud commands read `--host` and the root `cloud.host` the same way: as the URL's origin and path, with a trailing slash removed, so a trailing slash, an uppercase host or a default port no longer names a separate sign-in. Upgrade note: a login saved under a host spelled with a trailing slash, in uppercase or with `:443` is not found under the normalized spelling; run `akan login` once more.
- 18f0bd8: Fixes from a CodeQL code-scanning and code-quality pass:
  - The `"use client"` check that the build runs on every module no longer backtracks exponentially on leading block comments (about 30 one-line comments hung the build), and it no longer reads `/* a */ x /* b */ "use client"` as a directive.
  - A package `exports` wildcard target with more than one `*` has every `*` replaced, as Node does, in the build's resolver and the barrel-imports plugin.
  - A tunnel agent ignores a gateway heartbeat outside 1 s to 5 min and keeps the 30 s default; Bun runs a NaN, negative or over-2^31 interval every millisecond.
  - The in-page agent's screen text prints no `data:` or `vbscript:` link, in any letter case, as it already printed no `javascript:` one.
  - A markdown link label or a mention label no longer spans a `[` or `@[` where another one starts: `[a [b](u)` links `b`.
  - `web_fetch` decodes `&amp;` last, so `&amp;lt;` reads as `&lt;`, and strips `</script >`-style end tags.
  - Native: `google_services.xml` escapes backslashes, a share refuses a `vbscript:` link, and the dev shim escapes `<`, `>`, U+2028 and U+2029 in the values it inlines.
  - `trimSlashes` and `trimTrailingSlashes` in `akanjs/common` trim in linear time; the framework's slash, email, translation and route-parsing regexes are now linear with the same results.

- 9c87ed3: `akan lint` checks React's own hooks. Biome's `useHookAtTopLevel` runs on every `.tsx` under `apps/` and `libs/` except tests, and reports a `useState`, `useEffect` or other `use…` call behind a condition, in a loop or after an early `return`. The shared Biome config had it off, so such a call passed lint and broke the hook order only at runtime.

  `no-conditional-st-hook` judges an `st` hook by the nearest function around it. An `st` hook at the top of a component defined inside `useMemo` or picked by a module-level ternary passes, as does one in a `for` loop's initializer, which runs once. The rule now also reports an `st` hook in a default value, on the right of `||=`, `&&=` or `??=`, in the arguments of an optional call such as `props.format?.(st.use.x())`, written with computed access such as `st["use"].x()`, and in a render function passed by name, such as `renderList={renderList}`.

  Upgrade note: a workspace whose components call a React hook conditionally now fails `akan lint` until the hook moves to the top of the component.

- 50afb48: A Tailwind class with a bracket nested inside its arbitrary part, such as `[[data-theme=light]_&]:block`, `has-[[aria-expanded=true]]:opacity-100`, `[&_[data-slot=x]]:p-2` or `[&:has([data-state=open])]:p-1`, now compiles. The source scanner cut each one at the inner `]`, so Tailwind never saw the class and its rule was left out of the built CSS without a warning. The candidate cache's version is bumped, so the scanner reads every file again on the next build instead of reusing the cut classes.
- bd6f9e6: Dependency refresh for the published packages:
  - **React 19.3.1** (`react`, `react-dom`, `react-server-dom-webpack`), together with the 19.0.9 / 19.1.10 / 19.2.9 backports of the same day.
  - **Majors**: `chalk` 6, `commander` 15, `fontaine` 1, `firebase` 13 (optional peer), `happy-dom` / `@happy-dom/global-registrator` 21 (optional peers; CSS and iframe loading are now off by default).
  - **Minors and patches**: `lexical` and every `@lexical/*` 0.52, `typebox` 1.3.37, `@biomejs/biome` 2.5.14, `@inquirer/prompts`, `@tailwindcss/node` / `tailwindcss` 4.3.3, `dayjs`, `immer`, `ignore`, `ora`, `string-width`, `subset-font`, `tailwind-merge`, `tailwind-variants`, `protobufjs`, `react-icons`, `@react-spring/web`, `@playwright/test`, `@types/bun`, and `bullmq` / `ioredis` to their latest 5.x.

  Held back on purpose: `typescript` 7 (no compiler API, which devkit's scanners and transforms need), `ink` 7/8 (drop bracketed-paste markers and mouse reports from `useInput`, which `akan code`'s paste and wheel scrolling read), `ioredis` 6 (RESP3 by default) and `bullmq` 6 (backend rewrite), which need the conformance suite against real Redis, and `@biomejs/biome` 2.5.15 (reports `Object.keys(…).sort()` and other string sorts under `useArraySortCompare`).

  Upgrade note: a workspace pins `react` / `react-dom` to `19.3.1` to match the `akanjs` peer range.

- d9cfc2d: `akan subspace push` keeps whatever root `Jenkinsfile` and `akan.config.ts` a subspace has, a `Jenkinsfile` an earlier push left there included, and never delivers the workspace's.

  `akan build` reads the workspace `.env` as Bun's own loader does: an unquoted value ends at its first `#`, and a quoted one at its closing quote. An inline comment used to stay in the value, so `AKAN_PUBLIC_SERVE_DOMAIN=example.com # prod domain` reached the app's domains and its Dockerfile, whose `ENV` line Docker refused (`can't find = in "#"`). The image, its bundles and its domains now take `example.com`.

  Upgrade note: a subspace no longer receives the workspace's `Jenkinsfile`, which 3.0.2 pushed into every subspace. The copy an earlier push left becomes the subspace's own, so change it there. Quote a `.env` value that holds a `#`, as Bun's own loader already required.

- ce817b6: An external view shows `native.backgroundColor` until its page's first frame, and a Windows app's executable names the app as its company when `desktop.publisher` is unset instead of keeping Bun's own ("Oven"), which Explorer and Windows Firewall's prompt showed.
- 9ee3a60: Guideline text (`akan guideline show <name>`, MCP `get_guideline`) catches up with 3.1.0:
  - `workspaceOnboarding`, `conventions` and `ssrRule` gate a signed-in layout with `.guard(() => signedIn())` from `@libs/shared/webkit`, which a new workspace has only with `create-workspace --libs true`. `ssrRule` says a crawler gets a late redirect as a real 3xx.
  - `queryRule` and `workspaceRecipes` count `purge<Filter>` among a filter's methods, and `queryRule` says which queries a purge refuses.
  - `workspaceRecipes` and the `akan-store` skill list `invalidate<Model>()`, and the `workspaceRecipes` page sample no longer awaits its view.
  - `transportRule` adds a 408 and a 409 `idempotencyInFlight` to what `retry` retries.
  - `modelDocument` points search at a `text` role rather than a `"text"` index.
  - `runtimeRule` says an edge server starts with `/mcp` off and that `operationMode` scopes whole modules.
  - `workspaceOnboarding` says only `--sign true` code-signs a `publish-update` release.
  - `conventions`, `runtimeRule` and the READMEs name Bun 1.4.4, and the `mcp`, `apps` and `modern` server options describe the edge default and MCP Apps as shipped.

- ce817b6: Windows desktop apps:
  - An uninstall no longer leaves the app's exe behind when a watchdog starts the app again meanwhile. The stop step kills whatever starts from the folder until nothing runs, and deletes the exe in that same pass.
  - A setup no longer fails when a watchdog starts the app again between the stop and the folder swap. The stop step moves the install folder to `<folder>.setup-old` in the pass that finds nothing running; the setup then checks the unpacked files and moves the folder back when they are incomplete, before the second rename puts the new files in place.
  - A setup run with `/S` shows no "Verifying installer" window over a kiosk. NSIS shows it whatever `/S` says, so the setup no longer CRC-checks itself.
  - Two launches from different kinds of session no longer both run as the first instance. Before, a launch from an SSH or service-started session and one from the desktop each started their own server on the same data, because the single-instance pipe name hashed USERDOMAIN, which differs between those sessions. The pipe name now comes from the account SID in the process token, read through `bun:ffi`, and from the profile folder only where the token cannot be read. A running instance of the older build is not found across the upgrade, but the setup stops it first anyway.
  - A gate plugin is waited for up to 30 s, not 3, so a slow single-instance check can no longer let a second launch start its server before it exits.
  - The launch phase's own deadline, on every desktop OS, is 45 s, the gate, setup and ready waits added up, where it was 18 s, so a launch whose gate is still deciding is no longer ended early.
  - A setup's or uninstall's stop step that hangs is ended after a minute and counts as a failed stop. A setup then reports the app in use, where before it waited as long as the stop did.
  - The running instance logs one line when another launch hands over to it, with the argument count only, so a launch with no console of its own still leaves a trace.
- ce817b6: `native.backgroundColor` (one color or `{ light, dark }`) is what a native window shows before its page paints, and the splash's default, so a dark screen no longer flashes white. `native.desktop.publisher` names a Windows app's publisher in Apps & features, in its setup program and in its executable. On Windows, `window.setCursorVisible(false)` hides the pointer over the window's external views too, in every document they load, until it is shown again.
- 645b859: A native plugin's `ios.sources` and `android.sources` accept the extglob forms Bun 1.4.4's glob added: `!(…)`, `@(…)` and `+(…)` (for example `ios/!(Preview).swift`). They used to be read as one literal file name and failed the build with "source … not found". `?(…)`, `*(…)` and brace ranges such as `{1..3}` already reached the glob.
- def5a20: Every native build and update pack records the `AKAN_PUBLIC_*` values its web bundle inlined in `bundle.json` as `web.publicEnv`, with a `web.publicEnvHash`; `pack.json` carries the hash too. Keys `akan.config.ts` derives are left out. A target with `updates` refuses a value an update could not carry: a key naming a secret, a non-string, a control character, or more than 256 keys or 64 KiB.

  `--public-env <file>` on `release-ios`, `release-android`, `pack-update`, `push-update` and `register-binary` builds the web bundle with exactly those values, taken from a JSON map or a store build's `bundle.json`; the shell's and `.env`'s other `AKAN_PUBLIC_*` are dropped. `pack-update --against` repeats what that store build recorded, and a pack whose values differ needs a new store build (exit 2). `register-binary` repeats what the store build recorded.

- ce817b6: Native app fixes:
  - **Desktop updates keep the installed app's signer.**
    - On macOS, an app signed with a Developer ID team refuses a downloaded release that the same team did not sign.
    - On Windows, an app whose exe has a valid Authenticode signature refuses a release whose exe isn't signed by the same subject. The check runs in PowerShell, Constrained Language Mode included. Where AppLocker, SRP or WDAC keeps PowerShell from running, a signed app refuses every release, since none can be checked; update such PCs with the installer.
    - An ad hoc or unsigned installed app takes releases as before.
    - A refused release is recorded as failed (`NOT_ALLOWED`) and is not offered again.
  - **Phone web updates packed on Windows** (`akan pack-update`, `akan-native update publish`) list the files in subfolders with `/`. They listed them with `\`, which phones refuse, and their web hash now matches a store build made on another OS.
  - **iOS:** a pending web bundle becomes the trial when the first window asks for its page, not at launch. A silent push that launches the app in the background no longer starts a trial that the next launch rolls back as `relaunch`.
  - **Android:**
    - A destroyed activity's ready timer no longer fires after `recreate()` and rolls back the trial its new activity runs.
    - A downloaded web bundle can no longer be pruned between its move into place and its staging.

  Upgrade note: build every desktop release the way the installed app was signed, with `--sign` and the same `AKAN_NATIVE_MACOS_*` / `AKAN_NATIVE_WINDOWS_*` identity. A signed installed app now refuses an unsigned or differently signed release, so republish that release signed.

- ce817b6: `router.push` / `router.replace` take `{ shallow: true }`: on an SSR page a query-only change writes the URL and the store without asking the server for the page, and back/forward between such entries stays shallow. `Tooltip` draws on the overlay layer and flips to the side with room, so it no longer clips inside a scrolling list or widens it. An SSR document links `rootLayout().manifest()` at `/manifest.webmanifest` (the basePath's own when it is visible), which the server answers, instead of a `data:` URL. An input smaller than 16px is drawn at 16px on a touch screen, where iOS would zoom into it, and a caller's own `text-*` still sets its size. `BottomSheet` reports a dismissal once and never on mount, locks the page while open, pads for the safe area, and opens on the overlay layer above the frame. Upgrade note: `Tooltip`'s bubble is no longer in the DOM until it opens; a test that read it beside its trigger reads the trigger's own text instead.
- 07b8248: A new lint rule, `no-conditional-st-hook`, runs on every `.tsx` under `apps/` and `libs/`. It reports an `st` hook that does not run on every render:
  - The hooks it checks are `st.use.*`, `st.slice.<name>.use.*`, `st.sel`, `st.ref`, and the last step of `st.tool(…)` (`.exec` / `.card`), `st.useState(…)` (`.init`) and `st.expose(…)` (`.value`).
  - It reports them on the right of `||`, `&&` or `??`, in a ternary branch, an `if` / `else` body, a `switch` case, a loop or a `catch` block, and in a callback that a component hands to a call or a JSX prop.

  Biome's `useHookAtTopLevel` cannot see these hooks, because their names do not start with `use`. A skipped call shifts every later hook by one slot, and production React does not check the order. A later `useRef` then gets another hook's frozen store value, and the screen crashes with "Cannot add property current, object is not extensible".

  The fix is to read each hook into its own `const` at the top of the component, then combine the values.

  The rule does not report a hook after an early `return`, or one inside a local helper the component calls.

  Upgrade note: `akan lint` now fails on these call sites. One common case is a hook inside `Load.Units`' `renderList`. `Load.Units` calls it only while the list is non-empty, or when `renderEmpty={false}`. Move the hook into the component that renders `Load.Units`.

- ce817b6: A server env profile build (`akan build --profile <p>`, `native.desktop.server.profile`) swaps each lib's env defaults as it swaps the app's: for the lib's `env/env.server.testing.<p>.ts`, which the build refuses when a secret-named key holds a value, or for the defaults with every secret-named value left out, named in a build warning. A secret name is one `Logger.isSecretKey` masks, and everything under such a key counts, so an `iapVerify` or service-account block is left out whole; under any key, a URL holding a password or a secret-named query parameter is a secret too. A profile file that imports the file it replaces is refused, and so is a lib default a JSON snapshot cannot hold (a function, `Map`, `Set`, `Date`, class instance, bigint or non-finite number) unless the lib has a profile file.

  Upgrade note: a desktop app that carries its server is refused a release build or `publish-update`, signed or not, while that server's bundle holds a secret value of the workspace's server env files; build its server with a profile (`native.desktop.server.profile`).

- 2c5b833: `LibsqlDatabase` is removed, along with the `@libsql/client` optional peer dependency, `LibsqlDatabaseConfig`, the `database.libsql` server env and the `LIBSQL_URL` / `LIBSQL_URI` / `LIBSQL_AUTH_TOKEN` variables. No database mode used it: `single` and `multiple` run on `SqliteDatabase`, `cluster` on `PostgresDatabase`. Upgrade note: an app that applied `LibsqlDatabase` itself moves to `SqliteDatabase` for a local file or to `cluster` mode for a shared server.
- 6b5646e: - The akan CLI runs in a workspace with no root `.env`: the workspace root is the folder with `package.json`, `tsconfig.json` and an `apps/`, `libs/` or `pkgs/` folder. Unset, `AKAN_PUBLIC_REPO_NAME` falls back to the origin remote's name and `AKAN_PUBLIC_SERVE_DOMAIN` to `localhost`; `akan build` and the redis/postgres tunnels refuse either fallback for any environment but `local`.
  - The theme contrast check reads every theme block. It used to read every other block, and none after an `@source` line, so on the framework stylesheet it checked only the light theme. `akan lint` may now report contrast failures in a `:root` or dark theme that were always there.
  - `declaredCustomProperties` skips a whole `@theme` block, nested `@keyframes` included, and ignores tokens inside comments. Theme CSS and the generated `useClient.ts` are parsed in linear time.
  - `akan agent install` writes an `AGENTS.md` about 60% smaller: the conventions guideline keeps the rules and points at the on-demand guidelines for the detail, and a new `pageRule` guideline covers routing.
- 5914378: A `.loading()` on a layout that sits at a root boundary — `(group)/_layout.tsx`, or `(group)/<segment>/_layout.tsx` such as `(docs)/docs/_layout.tsx` — now reaches the route's Suspense boundaries. The generated wrapper that takes that layout's place in the route stack re-exported `NotFound`, `Error` and `pageConfig` but not `Loading`, so the stage was dropped silently: a streamed render flushed the shell around an empty content area, painting the footer directly under the header until the page arrived.
- ee190b9: On Windows, a generated root layout named its layout files with backslashes, as in `page\_layout.tsx`. The names appear in the route-convention errors that `resolveRouteModule` and `assertGuardOnChain` throw. They now use `/` on every OS (`page/_layout.tsx`), so the generated file reads the same everywhere.
- ce817b6: `rootLayout().viewport({ fitCover, interactiveWidget, themeColor })` writes the document's `viewport` and `theme-color` meta, on the server and in the CSR shell; a native app draws under the notch by default, and a per-theme `themeColor` follows a theme switch. Route heads now merge root first: a deeper `.head()` replaces the `<title>`, a `<meta>` with the same `name` or `property`, and a canonical, manifest or icon link, and keeps the rest. Upgrade note: a page that restated its root's manifest, icon or theme tags can drop them, and an ancestor's head now renders under every page that writes its own.
- 17aa243: A route can check who may open it before anything on it renders. `rootLayout()`, `layout()` and `page()` take a `.guard(fn)` stage, declared at most once per route. It receives the route's typed arguments and `lang` (a layout's guard gets no `children`). It refuses with `router.redirect()` or `router.notFound()`, or with `getSelf({ unauthorize })` from a guard. The new `signedIn()` helper in `libs/shared/webkit` does the last of these.
  - **Server render.** Every guard in the chain runs in order before any layout body starts, root layout first, and before the route's arguments are checked. A redirect after an awaited query is now a real 307, and a not-found is a 404. Before this, a refusal raised inside a layout body after I/O arrived as a late, in-stream redirect. A query inside a guard that the server refuses with 403 or 404 (an owner check, for example) answers not-found, so the page does not tell anyone the record exists.
  - **Client navigation.** A page's layers wait for its guards. Their verdict is kept by what the guards read, so a move that changes only a query no guard reads keeps it. It lasts while a layer of that location is on screen. Only the page in front asks: a parked page, or the one under the current page during a swipe back, asks nothing. Back in front, a cached page included, it asks again in the background while what it drew stays; a refusal moves the router and blanks it, and a failure shows as a failed render. A legacy page keeps the props it was let in with while a new location is checked. A guard that moves the router ends the chain, and the page draws nothing. A refused or failed check runs again when its layer is retried. Root layouts are drawn once for every page and are not gated themselves, but their guards still run in each page's chain, and a legacy page under them waits for them too.
  - **A refusal shows nothing of what it refused.** The not-found page that a guard's `router.notFound()` answers is drawn under the layouts above the refusing guard only, with no route head; a guard that throws a string is cut the same way. A path no page matches asks the guards of the layouts its not-found would be drawn under first: a redirect answers as one, and a refusal keeps only the layouts above it.
  - **`guard` is a stage only.** A legacy module (a default function beside named exports) that exports `guard` fails to load and fails `akan build`, a legacy root layout included.
  - **MCP.** A page prompt runs its route's guards before its bodies, so a refusal ends the prompt as a redirect or a not-found. `prompts/list` and the app tools in `tools/list` show only the screens whose guards admit the caller. In a listing, no arguments are known yet: a guard that reads one counts as admitting the caller there, and is checked again when the prompt or tool is called. If the guards do not answer within the list wait, the list is served unfiltered, and the calls are still checked. `resources/list` shows a UI host only the views of the apps it may call. A caller's listing verdict is kept for 5 seconds, so a host that lists tools, prompts and resources in a row runs the guards once.

  A generated root layout passes the user layout's guard through. When there is no ancestor root, it composes the app root's guard and the user layout's guard with the new `RouteGuards.compose`.

- 63479ae: The files `akan page` writes, and those of the app and library component and scalar scaffolds, now pass `biome check` as written, instead of starting with a blank line and leaving imports unsorted. The CRUD page scaffolds and the sample app's task pages hand each `fetch.init*` / `view*` / `edit*` result to its section unawaited, so the page shell is sent first and each section fills in behind its own boundary, and the single-page CRUD scaffold gives `Model.New` a `trigger` instead of a `className` it does not take. The conventions guideline's page body rule says the same: await only what the shell reads, through one `Promise.all`. Scaffolds (`akan create-*`, `akan page`, workspace and package templates) format only the files they wrote: an existing file they left alone is no longer reformatted.
- ce817b6: The refusal a desktop build gives when its server bundle holds an env secret names the bundle file and the env file with `/` on every OS, as the rest of akan's messages do, instead of `apps\demo\env\…` on Windows.
- 576df96: An MCP App view or CSR shell that draws `@lexical/code-prism` under a `lazy()` component no longer fails with `ReferenceError: Prism is not defined` (a host shows "The page failed to load."). These single-file bundles don't split, and Bun (1.4.4 included) runs a module that only an `import()` reaches with its ESM imports ahead of its CommonJS ones, whatever their order, so the Prism language files ran before the `prismjs` they extend. A vendor module's bare import of a module that may run late now goes through a shim that imports the same specifier, so it runs where it is written. ES module targets and packages that declare `sideEffects` are left to the bundler, so a bundle changes by the shims alone.
- b56d305: The generated barrels (`cnst`, `db`, `dict`, `sig`, `st`, and the facet indexes) list modules in name order instead of the order the filesystem returns them, so two machines building the same commit produce the same CSR bundle. A store action or state key that two stores both define was decided by that order; it is now decided by module name.
- ce817b6: `akan subspace push` and `akan subspace plan` name the setting behind a refused branch: ``Branch "x" is not pushable. `subspace.pushableBranches` in the workspace root akan.config.ts allows: main, develop, debug``. The message used to say only where the subspace settings live.
- ce817b6: `fetch.clone({ retry })` and a call's `{ retry, idempotencyKey }` retry an unreachable server, a 502/503/504 and a 429 after its Retry-After on a jittered backoff, within the call's one deadline; a mutation retries under one `Idempotency-Key`, and the server runs a mutation once per key, caller and arguments, answering a repeat with the first result (409 `base.error.idempotencyInFlight` while it runs) — a signed-out call, or one whose handler returns a `Response`, runs every time. The websocket client reconnects on a jittered exponential backoff (`ws: { reconnect, headers, tls, onStateChange, onRevoked, onError }`), sends a server-side client's token with the upgrade, numbers each room's frames, drops a repeat and calls `onResync` at a hole, and a resubscribe gets the frames it missed since its own subscribe replayed by a solo server on the built-in pub/sub (a Redis-backed or custom adaptor, and a `pubsub(Binary)` room, resync instead). `Model.upsertById(data, { preserveTimestamps })` writes a record under its own id with no hook. An insight field sums with `accumulate: { $sum: "<field>", ...condition }`. A `process` job's backoff takes `maxDelay` and its internal an `onFailed` dead-letter hook. Fixes: a live slice's `.live({ payload: "id" })` reaches its rooms; Tailwind v4's `top-(--x)` shorthand compiles; the root layout's manifest link is in the document head, where Chromium reads it.
- Updated dependencies [4fc3902]
- Updated dependencies [ce817b6]
- Updated dependencies [ed26089]
- Updated dependencies [8aaa0c6]
- Updated dependencies [ce817b6]
- Updated dependencies [b1165ba]
- Updated dependencies [2082ccd]
- Updated dependencies [1c577db]
- Updated dependencies [ce817b6]
- Updated dependencies [7cb97fa]
- Updated dependencies [1dd54bf]
- Updated dependencies [78e785e]
- Updated dependencies [63479ae]
- Updated dependencies [a597881]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [63479ae]
- Updated dependencies [ce817b6]
- Updated dependencies [18f0bd8]
- Updated dependencies [b1165ba]
- Updated dependencies [63479ae]
- Updated dependencies [bea9eb7]
- Updated dependencies [ce817b6]
- Updated dependencies [a6577eb]
- Updated dependencies [297f437]
- Updated dependencies [531ab68]
- Updated dependencies [8bf9f8e]
- Updated dependencies [bd6f9e6]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [2c5b833]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [77411ef]
- Updated dependencies [70ebbb4]
- Updated dependencies [ea39ba0]
- Updated dependencies [b1165ba]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [b1165ba]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [b1165ba]
- Updated dependencies [9ee3a60]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [6294981]
- Updated dependencies [113fab2]
- Updated dependencies [ce817b6]
- Updated dependencies [2cb9c0f]
- Updated dependencies [ee01a4c]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [b1165ba]
- Updated dependencies [ce817b6]
- Updated dependencies [0c1f96b]
- Updated dependencies [658e59a]
- Updated dependencies [5a94516]
- Updated dependencies [509ba6f]
- Updated dependencies [ce817b6]
- Updated dependencies [b1165ba]
- Updated dependencies [f6b70d8]
- Updated dependencies [17aa243]
- Updated dependencies [ce817b6]
- Updated dependencies [3e275c2]
- Updated dependencies [7b8c6c7]
- Updated dependencies [63479ae]
- Updated dependencies [50afb48]
- Updated dependencies [4ed48d0]
- Updated dependencies [63479ae]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [e200ce1]
- Updated dependencies [fe1e27d]
- Updated dependencies [ce817b6]
- Updated dependencies [f949da0]
- Updated dependencies [ce817b6]
- Updated dependencies [b1165ba]
- Updated dependencies [9bf9181]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [ac753ff]
- Updated dependencies [ce817b6]
- Updated dependencies [17aa243]
- Updated dependencies [6e5a402]
- Updated dependencies [3b7e57d]
- Updated dependencies [ce817b6]
- Updated dependencies [1324d30]
- Updated dependencies [329bd79]
- Updated dependencies [2c5b833]
- Updated dependencies [ce817b6]
- Updated dependencies [c184074]
- Updated dependencies [6b5646e]
- Updated dependencies [ce817b6]
- Updated dependencies [17aa243]
- Updated dependencies [2c5b833]
- Updated dependencies [6183f95]
- Updated dependencies [8201174]
- Updated dependencies [ce817b6]
- Updated dependencies [fd52c2c]
- Updated dependencies [8ba25ec]
- Updated dependencies [ce817b6]
- Updated dependencies [bb7a8cd]
- Updated dependencies [f5c1f70]
- Updated dependencies [b1165ba]
- Updated dependencies [b7e969e]
- Updated dependencies [471665c]
- Updated dependencies [92a62ca]
- Updated dependencies [6dabbf8]
- Updated dependencies [b1165ba]
- Updated dependencies [ce817b6]
- Updated dependencies [181789d]
- Updated dependencies [a1b32c7]
- Updated dependencies [ca888e7]
- Updated dependencies [63479ae]
- Updated dependencies [ce817b6]
- Updated dependencies [ce817b6]
- Updated dependencies [587d530]
- Updated dependencies [ce817b6]
- Updated dependencies [b1165ba]
- Updated dependencies [00e39db]
- Updated dependencies [cebac7d]
  - akanjs@3.1.0

## 3.0.2

### Minor Changes

- be8ed50: New lint rules: `no-unguarded-endpoint` warns on an endpoint, named slice or root slice that declares no guards, and `no-double-brace-placeholder` refuses `{{name}}` in a dictionary error/translate entry. `no-throw-raw-error` also warns on a raw `Error` constructed without `throw`, and `no-inline-color` warns on color literals in SVG color attributes and `el.style` writes.
- af66669: Native builds moved from `apps/<app>/.akan/native/<target>` to `dist/native/<app>/<target>` (`build/<platform>`, `dev/<platform>`, `web`, `bin`, `updates`). It sits outside `dist/apps/<app>`, which every `akan build` empties, so a signed release waiting for upload survives the next build. Upload what is waiting in an old `.akan/native/<target>/updates` and delete the folder: `akan start` keeps it and warns until then. A CI step that collects installers reads `dist/native/<app>/*/build/*/` now, and `pack-update`'s default output is `dist/native/<app>/<target>/updates/<platform>`.
- af66669: The macOS dmg `build-desktop --installer true` makes opens on a drag-to-Applications window: no toolbar, sidebar or status bar, 128 pt icons of the app and the Applications link on a background with an arrow between them (1x and 2x in one multi-resolution TIFF), and the app's icon on the mounted disk (`.VolumeIcon.icns`). Its own files (`.background`, `.VolumeIcon.icns`, `.DS_Store`, `.fseventsd`) are hidden. The window is a `.DS_Store` written directly while a read-write image is mounted, never through Finder or AppleScript, so a headless CI builds the same image; the compressed image is made afterwards and is what gets signed, notarized and stapled. `native.desktop.dmg` (a target's too) replaces the background (`background`, `background2x`, or `false`) and moves the window and the icons (`window`, `iconSize`, `textSize`, `app`, `applications`, in points); the default background lines up with the default positions only.
- be8ed50: `akan sync` prunes a root-declared dependency nothing imports and realigns every root-declared entry to the root's version; `package.json#akan.keepDependencies`, `externalLibs` and `trustedDependencies` are always kept. `akan install-library` keeps the root's versions and only adds what the root lacks.

### Patch Changes

- af66669: `akan build-desktop` builds for this computer's CPU without asking; `--arch arm64|x64` picks another one. Any CLI option declared both `enum` and `nullable` is now `null` when left out instead of prompting for one of its choices.
- af66669: Upgrading may stop `akan sync` (and every command that runs it, `build-desktop` included) with a scan-convention error on a hand-written `index.tsx`, `index.jsx` or `index.mts` at the root of `ui/`, `webkit/`, `srvkit/`, `common/` or `plugin/`. Bun loads that file ahead of the generated `index.ts` while TypeScript checks `index.ts`, so a name only the generated barrel exports typechecks and is undefined at runtime. Delete the file: the generated barrel re-exports every file and folder of the facet. A namespace it built belongs in `<facet>/<Folder>/index.tsx`, which the check leaves alone.
- be8ed50: Generated barrels, module indexes and `akan.*.json` are written exactly as Biome prints them, so `akan lint --no-fix` passes right after a sync.
- af66669: A native build's `--env` reaches its CSR bundle. The CSR builds passed `env: "AKAN_PUBLIC_*"` to `Bun.build`, which inlines the `.env` Bun read when the process started and ranks it above `define`, so `build-desktop --env debug` shipped the root `.env`'s `AKAN_PUBLIC_ENV=local` and called `http://localhost:8282`, and `akan build` baked back the operation mode and ports it had just dropped. Every `AKAN_PUBLIC_*` now comes from `process.env` through `define` alone, and `akan build` drops `AKAN_PUBLIC_CLIENT_PORT` / `AKAN_PUBLIC_SERVER_PORT` from `process.env` as well, so a port in `.env` is no longer baked in.
- af66669: A Linux desktop app's window is named after its app id (X11 `WM_CLASS`, Wayland `app_id`), so a dock or task bar finds its `<app id>.desktop` and shows that entry's name and icon instead of a generic one; the dock plugin's badge and progress name the same entry. The AppImage `build-desktop --installer true` makes carries `<app id>.desktop` with `StartupWMClass=<app id>` and `<app id>.png`, so the entry AppImageLauncher or appimaged installs under another file name still matches the window. The hidden entry that handles the app's deep links now shows the app's icon (installed as `~/.local/share/icons/hicolor/256x256/apps/<app id>.png`), and from an AppImage it starts the AppImage itself (`$APPIMAGE`) rather than the mount point it ran from, which is gone once the app quits, so a link opened after quitting the app no longer fails.
- af66669: A `--env local` release build (`build-*`, `release-*`, `start-* --release true`, `publish-update`) calls the app's own dev server: its `env.runtime.json` names `PUBLIC_AKAN_SERVER_URL=http://localhost:<dev port>`, the port `akan start` gives the app (`AKAN_DEV_PORT`, else its place among the apps). Before, it always called 8282, which in a workspace with several apps is another app or nothing. A target that carries its server keeps the URL its server hands the page at launch, and an `AKAN_PUBLIC_SERVER_URL` the bundle was built with still wins.
- be8ed50: `akan quality scan` no longer flags a non-exported interface or type declared beside a class.
- 73a81da: Let non-local single database mode development servers continue when the Redis SSH tunnel is unavailable, warning with the SSH target and underlying connection errors and setting an explicitly unavailable Redis host instead of falling back to a local Redis instance. Working tunnels remain available to custom Redis adaptors, while multiple and cluster modes still require Redis and local development remains unchanged.
- Updated dependencies [be8ed50]
- Updated dependencies [af66669]
- Updated dependencies [be8ed50]
- Updated dependencies [be8ed50]
- Updated dependencies [be8ed50]
- Updated dependencies [be8ed50]
- Updated dependencies [be8ed50]
- Updated dependencies [be8ed50]
- Updated dependencies [af66669]
- Updated dependencies [af66669]
- Updated dependencies [bd55713]
- Updated dependencies [be8ed50]
- Updated dependencies [be8ed50]
- Updated dependencies [be8ed50]
- Updated dependencies [be8ed50]
- Updated dependencies [a789952]
- Updated dependencies [be8ed50]
- Updated dependencies [be8ed50]
  - akanjs@3.1.0

## 3.0.1

### Minor Changes

- 4871ae5: New lint rule `no-static-in-object-light-model` for `*.constant.ts`: a `static` on an `XObject` or `LightX` class is an error. The full model `via(XObject, LightX, …)` mixes in their prototypes only, so such a static never reaches `X`; declare it on `XInput` (or a scalar), `X`, or `XInsight` instead.

### Patch Changes

- Updated dependencies [4871ae5]
- Updated dependencies [4871ae5]
- Updated dependencies [4871ae5]
  - akanjs@3.1.0

## 3.0.0

### Minor Changes

- ccf2ae2: A CSR dev page — `?csr=true`, `/__csr`, and every native dev build — updates in place on save instead of reloading.
  - `akan start` serves the CSR page as a module registry: each module is its own factory, and a save sends only the
    modules it changed. A component edit keeps hook and DOM state (React Fast Refresh), a store edit keeps the store,
    and a build error shows the overlay and recovers without a reload.
  - A page or layout edit swaps that route in place through `replacePages`: the page stack, history and stores stay,
    and so does the state of the components under the edited page or layout. A `*.constant.ts`, an added or removed
    route, a new npm dependency or a signal/dictionary change still reloads.
  - `AKAN_DEV_CSR=artifact` brings back the single-file dev bundle, which reloads on every save. `akan build` and a
    release mobile build are unchanged.
  - HMR sockets now say what they are: a CSR page connects as `/_akan/hmr?client=csr` and gets `csr-update` instead of
    the SSR `reload` and `rsc-refresh`, and a page that missed an update while disconnected reloads
    when it reconnects.

- ccf2ae2: A Windows desktop app can share its screen without the picker

  `native.desktop.screenCapture: "auto"` in `akan.config.ts`, or `desktop.screenCapture` on one target, makes the
  Windows app answer the page's `getDisplayMedia()` with the first screen at once, without the picker and without a user
  gesture, for remote support on a screen nobody attends. It is Chromium's switch for automated media tests and covers
  every media request, so leave it off in an app whose pages ask for a camera or a microphone. The default `"picker"`
  keeps the picker; macOS and Linux ignore it.

- ccf2ae2: `akan build-desktop --installer` makes a Windows setup program

  On Windows the build adds `<file>-<version>-<arch>-setup.exe`, made with NSIS (`winget install NSIS.NSIS`). It installs
  for the current user under `%LOCALAPPDATA%\Programs\<app name>`, where the updates plugin swaps the app without an
  administrator, with a Start menu shortcut and an uninstall entry. `/S` installs silently and `/RUN` starts the app
  afterwards, and a PC without the WebView2 Runtime gets it. The program is not code-signed yet.
  - What can fail without touching the installed app comes first: WebView2, then the new files, unpacked beside the
    folder. Only then is a copy of the app running from the folder stopped, found by its path, and the folder swapped by
    two renames. A swap that fails puts the old folder back, and with `/RUN` the app left in place starts again.

  - The uninstaller lives beside the app folder (`<folder>.uninstall.exe`), not in the folder an update replaces, so
    Settings › Apps can still remove an updated app. It finds the folder from the uninstall entry and removes it with
    whatever updates left beside it (`.previous`, unpacked or failed releases) and itself, the launch-at-login entry and
    the updates state; the server's data stays. An uninstaller that cannot be
    written there (a `/D=` right under a drive root) fails the install.
  - The Start menu shortcut and the app `/RUN` or the last page starts work in `%LOCALAPPDATA%`: Windows cannot rename a
    folder some process works in, which is what applying an update does.
  - `/RUN` starts the app after a silent install only; an interactive one offers it on its last page.
  - Run again without `/D=`, it installs into the folder the uninstall entry names, so a reinstall replaces the copy
    already installed wherever it was put, and a setup started while another one runs refuses to start.
  - A silent install that cannot finish exits with 2: files it could not write (the script is long-path aware, and the
    build warns when the deepest file nears 260 characters under `%LOCALAPPDATA%\Programs`), a WebView2 Runtime still
    missing after its setup ran (an interactive install asks), or a `/D=` folder holding someone else's files.
  - An update the app confirms sets the version Settings › Apps shows.

- ccf2ae2: `akan start-desktop <app>` (alias `sd`) runs a native target as a desktop app on this computer — macOS, Windows or
  Linux, whichever it is — the way `start-ios` and `start-android` run it on a phone: a debug build whose pages come
  from `akan start` through the dev gateway, so every save shows up, or with `--release` a release build of its own
  bundle. It takes `--target`, `--env`, `--release` and `--write`. `NativeApp` accepts the desktop platforms, and
  `NativeApp.desktopPlatform()` names this computer's.
- ccf2ae2: An app and a lib ship native plugins of their own from a `native/` folder

  A plugin the runtime has no builtin for sits in `apps/<app>/native/<id>/` (or `libs/<lib>/native/<id>/`), the folder
  named after the id in its `native-plugin.json`. It is listed nowhere: every mobile and desktop target of the app
  ships it, and its manifest says what runs on each platform. A lib's plugins reach only the apps that depend on it; an
  app's own plugin wins an id a lib also uses, and two libs claiming one id stop the build. `akan sync`, `akan doctor`
  and `akan quality scan` accept the folder.

  The page API is written with `definePlugin` from `akanjs/client/native` (which also exports `defineWebPlugin`,
  `createLiveValue`, `useLiveValue` and `usePluginEvent`), and the desktop part with `defineDesktopPlugin` from the new
  `akanjs/native/desktop`. A `native/` folder is out of the scope of `no-throw-raw-error` (a plugin throws
  `AkanNativeError`) and of `no-web-only-api-outside-webkit`. A plugin a target names by folder in `native.plugins` is now
  granted by its id instead of its path, and ships once when it is also the app's own `native/<id>`. A desktop plugin's
  `ctx.launch.exit(code)` after its setup ran past the launch phase's 3 s quits the app, since its window exists by then.

- ccf2ae2: An installed app updates itself: a phone its web bundle over the air, a desktop app the whole app.
  - `native.updates: { url, publicKey, channel?, readyTimeout? }` in `akan.config.ts`, per target too, the target's
    fields winning. It brings the runtime's `updates` plugin. A channel left unnamed is the backend env the binary is
    built for (`main`, `develop`, `debug`, …), so a `build-desktop` app (`debug` unless `--env` names another) takes
    only the releases published for that env.
  - The CSR frame confirms a release on trial once the first page is on screen, in every native shell (an unconfirmed
    one is rolled back at the next launch). On a phone it also keeps the bundle current by itself: at start and on each
    return to the front it looks for a newer one and downloads it, and it runs from the next cold start. A desktop
    release is the whole app and a relaunch, so the app checks, downloads and applies it on its own schedule. A dev
    build's pages are left alone. `akanjs/client/native` exports `updates`, `markReady` and `useUpdateState`.
  - `akan update-keygen <app> [--platform]` makes the signing key of the app's id once and prints its public half.
    `akan publish-update <app>` builds a release on this machine and signs it: the whole app for this computer's desktop
    OS and CPU (with the app's server when `desktop.server` says so for the target, as for `build-desktop`), or the
    web bundle for `--platform android|ios`. It writes the manifest and its files under `.akan/native/<target>/updates`,
    to upload to `updates.url`, on the channel of its `--env` (`main` unless named). `--channel` names only the manifest
    written, not the channel the release follows, so a pilot group gets a target whose `updates.channel` is the pilot's.
  - The updates folder holds only what is uploaded, and whoever can reach `updates.url` reads it: the updater sends no
    credentials, and a desktop release is the whole app, with the carried server's `private/` (the app's and its libs')
    and its env file.
  - `akan pack-update <app> --platform ios|android [--target] [--env] [--out]` writes an unsigned phone update instead,
    for a signer that keeps the key elsewhere: `files/<sha256>`, `bundle.json` and `manifest.template.json`, the
    manifest with `channel`, `sequence` and `bundle` left for the signer. `--against <store bundle.json>` also checks
    the bundle runs in that store build, writes `compat.json`, and fails when it needs a new binary. The signing
    contract is in the native runtime's architecture notes: fill the three fields, sign exactly the bytes you upload,
    upload `files/` first.
  - `publish-update` refuses a `--channel` outside the names `updates.channel` accepts (lowercase letters, digits, `.`,
    `_`, `-`) before it builds, and numbers a release past the one its channel already has in the updates folder,
    warning when this computer's clock is behind it. Apps compare against the time their own build was made, so keep the
    building and the publishing computers' clocks in step.
  - While a desktop release is on trial, `updates.check()` answers `available: false` for it and `updates.apply()`
    rejects with `NOT_ALLOWED`: applying would replace the app a failed trial goes back to.
  - A release of a desktop app that carries its server is confirmed only once that server answered ready and stayed up
    for 5 s, and only while it is up; its trial clock (`readyTimeout`) starts then, so a server slow on its first run
    (its new files being scanned) costs no rollback. A server that gives up, or is not up within 120 s of the start,
    rolls the release back at once; the release stays downloaded for the next apply, and its third such failure
    excludes it for good.
  - A desktop release's manifest says whether it carries a server, and an installed app refuses one that differs from
    itself before downloading anything (`check()` answers `available: false`, `download()` rejects with
    `NOT_ALLOWED`), since either way its pages' backend would change place. `publish-update` refuses, before it builds,
    a desktop release whose server presence differs from the channel's previous one: publish it on another channel
    (`updates.channel`), or remove that `<channel>.json` from the output folder to start the channel over. Turning
    `native.desktop.server` on or off for an app already installed takes a reinstall.
  - On Windows an app started from its install folder (the installer, the Start menu, Explorer) applies and rolls back
    updates: Windows renames no folder a process works in, so the app moves to its local data folder before the webview
    starts, and the update helper and the app it starts work elsewhere.
  - The update state and the unpacked releases live in the app's local data (`%LOCALAPPDATA%\<app id>\akan-native-updates`
    on Windows), and plugins get that folder as `ctx.appLocalDataDir`.
  - An app installed under another folder name (`/D=`, a renamed `.app`) takes updates; a download older than a
    reinstalled build is dropped; a Windows swap that did not happen (a file stayed locked, the helper never ran) keeps
    the release downloaded for the next apply until its third such failure excludes it. Reinstalling the app clears the
    list of releases the earlier install refused.
  - `publish-update` checks every target before anything builds — its `updates` settings, its native config, the
    signing key on this computer, and whether its channel's previous release carries a server as it would — so a CI
    without the key stops at once and a publish never releases only the first targets. It writes `<channel>.json`
    together with its signature.
    The channels `bundle`, `manifest.template` and `compat` are refused. `akan start` keeps `.akan/native`, where
    releases wait to be uploaded, and the `bin` downloads in `.akan/cache/bin`.

- ccf2ae2: An app image carries the server env of the environment it runs and no other.
  - `env/env.server.ts` imports every environment's file, so `akan build` used to bundle all of them into `server.js`:
    anyone holding the image of one environment could read the keys of every other. The backend build now keeps only
    `env.server.<AKAN_PUBLIC_ENV>.ts`, the environment the generated Dockerfile fixes, and swaps each other
    environment's file (`local`, `testing`, every branch) for exports that refuse to be read. Booting such an image under
    another `AKAN_PUBLIC_ENV` stops with `env/env.server.<name>.ts is not in this build` instead of running on a
    config it does not have. Nothing in `env/` needs to change.
  - An app's generated `server.ts` no longer re-exports `env` from `env.server.testing.ts`, which put the testing env in
    every image. Signal tests read it from the file. A script or test that imported `env` from an app's `server.ts`
    imports `./env/env.server.testing` instead. A lib's `server.ts` still exports it, since each app's
    `env.server.type.ts` spreads it as the lib's defaults.
  - Keys that already shipped in an image stay readable in it. Rotate them.
  - A build for a named `--env` (a mobile or desktop build) writes that env into the Dockerfile too, so the image boots
    the environment its `server.js` carries.

  **Breaking for an image started under another `AKAN_PUBLIC_ENV`, and for code importing `env` from an app's
  `server.ts`:** the image stops at boot until it runs the environment it was built for, and the import moves to
  `./env/env.server.testing`.

- ccf2ae2: A desktop app nobody attends recovers its page, relaunches itself and opens as a kiosk

  `native.desktop.recovery: "reload"`, for the app or one target, loads a page whose web process ended (a crash, a hang,
  out of memory) again, once per end, instead of showing an error page after the second end, waiting longer after each
  end in a row (1 s, doubling to a minute). It relaunches the app when the webview's browser process ends, where the app
  used to quit: at once the first time, then after 1 s doubling to a minute while each relaunched app dies within a
  minute, and after ten in a row it exits with code 1 instead of restarting for good.
  `native.desktop.window: { fullscreen, skipTaskbar }` opens the main window borderless fullscreen and without a taskbar
  button (Windows, Linux) from its first frame; a plugin's launch phase decides the same per launch with
  `ctx.launch.setWindow`. `app.relaunch()` ends the app and starts it again in a new process on the desktop and Android,
  and reloads the page on the web; one process starts one new app, however many windows or calls asked for it.
  `native.android.autoplay: true` lets media play with sound without a tap first, as it already does on iOS and the
  desktop.

  An app relaunched by an update on Windows no longer quits the moment it starts when `akan start-desktop` had started
  the one before it.

- ccf2ae2: A desktop app can carry the app's own server: with `native: { desktop: { server: true } }` in `akan.config.ts`, or
  `desktop.server` on one target, `akan build-desktop`, `akan start-desktop --release` and `akan publish-update` put the
  backend `akan build` made into the app, so it works on one computer with no backend elsewhere.
  - The build stages what the backend build wrote into `apps/<app>/.akan/desktop/server` — `main.js`, `server.js`, the
    chunks, `akan.build.json`, `private/`, and any `.node`, `.wasm` or file asset a bundled package brought — without the
    Dockerfile, the RSC worker, the console, `csr/` and `public/`. Its packages install there first
    (`bun install --production --prefer-offline`, without the RSC renderer and the drivers of every database mode but
    `single`), before `akan build` runs, so a computer that cannot reach the registry or find them in Bun's cache stops at
    once. The app needs `single` in `database.modes`; the command says so before it builds.
  - The backend is built for the command's own `--env`, not the workspace's `AKAN_PUBLIC_ENV` (the root `.env` usually
    names `local`), so `server.js` holds that environment's `env.server.<env>.ts` and no other.
  - What it carries is readable in plain text by anyone with the app: `private/` (each lib's too, under
    `private/libs/<lib>`), that `env.server.<env>.ts` and the server env defaults of the libs it uses (each lib's
    `env.server.testing.ts`). Keep deployment secrets out of them. It has no `public/`, and its working
    folder is its data folder: read a runtime file from the app folder (`AKAN_APP_DIR`, else the folder of `Bun.main`),
    never from `process.cwd()`.
  - At launch the shell starts it as a child on its own Bun (`BUN_BE_BUN`, with `.env`, `bunfig.toml` and
    auto-install off) on a loopback port, and hands the page its URL as `PUBLIC_AKAN_SERVER_URL`. The port of the last
    session comes first and a fresh one is picked only when it is taken, so an address registered somewhere usually
    stays valid from one launch to the next. The window waits for it up to 8 s.
  - It runs API only, `operationMode` edge, database mode `single`, SSR, CSR and MCP off, bound to 127.0.0.1 with every
    other Host refused. Any program on the computer can still call that port, so guard its endpoints as a network
    server's. It keeps its SQLite data, files, logs and a per-install JWT secret in the app data folder's
    `server/`, and a debug build, which has the release app's id, in its own `server-debug/`. On Windows that folder is
    `%LOCALAPPDATA%\<app id>\server`, not the Roaming folder a profile copies on every sign-in and an organisation may
    put on a file share, where SQLite's WAL does not work. Bun's transpiler cache goes to
    `<server data>/runtime/transpiler-cache`.
  - It trusts the operating system's CAs (`--use-system-ca`), as the page does, and gets the proxy and CA variables
    (`HTTP(S)_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `NODE_USE_SYSTEM_CA`) and the desktop session's
    (`DISPLAY`, `WAYLAND_DISPLAY`, the session bus, the audio server, `XDG_*`, and Windows' `ProgramFiles`, `ComSpec`,
    `PATHEXT` and the like), so a `bin` tool reaches what the page reaches and can open the screen, the audio server or a
    shell.
  - `AkanApp` takes `BUN_BE_BUN` off `process.env` at boot and gives it back only to a spawn of its own executable (the
    ops snapshot, which also gets the server's runtime flags), so a `bin` tool built with `bun build --compile` starts as
    itself rather than as the Bun CLI. A child started with `Bun.spawn` and no `env` still gets the environment the
    process started with, so pass `env: process.env`.
  - A crash restarts it on the same port (1 s doubling to 30 s; the fifth in a row gives up with an alert). A server that
    exits before its first ready starts again 250 ms later, on the same port while it is still free, so one that cannot
    boot gives up while the window still waits for it and the window opens at once with the alert. A server
    that cannot start at all (an unreadable `jwt.secret`, a data folder that cannot be made) still hands the page a
    loopback URL and shows the same alert once the window is up, so the page never falls back to the backend its bundle
    was built for. A restart that throws counts as one failure. Its standard error, and its standard output until it is
    ready, also go to `server/runtime/logs/server-output.log`, where a server that fails before it listens leaves its
    reason.
  - Quitting the app stops it within its 1 s shutdown budget, inside the launcher's 1.5 s grace, and a server still
    there after the grace is killed. On macOS and Linux it leads its own process group, and whatever it started ends
    with it: the launcher ends the group when the app quits, and when the app was killed or crashed — even while the
    server was still starting — the server sees its parent gone and ends the group itself, SIGTERM first and SIGKILL a
    second later. A process started `detached` leaves the group. On Windows the job object ends them all with the app.
  - It runs in one process: a `main.ts` or an env asking for a gateway and replicas (`replica`, `solo: false`,
    `AKAN_SOLO=false`, `AKAN_REPLICA`, `AKAN_COMMAND_TYPE=start`) does not boot in the app, and says which.
  - A native plugin follows the server with `ctx.server.state` and `ctx.server.onState` (`starting`, `up`,
    `restarting`, `gaveUp`, `stopped`), and a page with the `app` plugin's `serverState` event, so an app nobody attends
    can act on a server that gave up (`app.relaunch()`, say).
  - `XAUTHORITY`, `PULSE_COOKIE`, `PULSE_RUNTIME_PATH` and `XDG_DATA_DIRS` reach it too. A second launch that hands
    over to the first starts none. The single-instance plugin comes with it.
  - `akan start-desktop` without `--release`, for such a target, follows this checkout's dev server already answering on
    the app's dev port, or starts `akan start` in the same command and opens the app once it serves; it asks for one
    target before it starts one, needs `single` as a release does, and stops at once when that dev server fails to boot
    (a replica's crash loop included) instead of waiting it out. Ctrl+C or closing the app stops the app, then the dev
    server it started, then the local database, one after another, and exits 130.
  - `akan start-desktop --release` of such a target shows the carried server's lines at the level its logger wrote them.
  - `AkanAppConfig.getProductionEnv()` is the env the image runs with; the Dockerfile's `ENV` lines come from it (same
    keys and order, without the two blank lines the template used to leave).

- ccf2ae2: `akan build-desktop --arch arm64|x64` picks the CPU a Windows or Linux desktop app runs on

  A desktop app is still built on its own OS, now for either of its CPUs: the Rust library is built for that target,
  the executable with `bun build --compile --target=bun-<os>-<arch>`, the carried server installs with
  `bun install --cpu=<arch>` so its addons' prebuilt binaries are that CPU's, and each `bin` entry is that platform's.
  The setup program and the AppImage name the CPU they hold. A macOS app is Apple silicon only: Intel Macs are not a
  target, so `--arch x64` on macOS is refused.

- ccf2ae2: `bin` in `akan.config.ts` puts executables in a desktop app, and the build says what the image installs that the app does not

  A desktop app ran whatever `ffmpeg` the user's computer had on its PATH, if any, and a Finder-launched app sees only
  `/usr/bin:/bin:/usr/sbin:/sbin`. `bin` names an executable and, per platform (`darwin-arm64`, `win32-x64`, …), where it
  comes from: a download with its `sha256` (an archive takes `file`, the executable inside it) or a path next to the
  declaring `akan.config.ts`. `build-desktop` and `start-desktop` fetch the file for the computer they build on, check it,
  and carry it in the app's `bin/`, which the app puts first on its PATH: the carried server's `spawn("ffmpeg")` runs
  that file, and a native plugin finds it in `ctx.binDir`. A download is kept as `download` plus its URL's extension
  (`.zip`, `.tar.xz`, `.exe`, …), never under a name the URL spells. Bun's own `spawn` without `env` reads the environment the app
  started with, so a plugin passes `env: process.env` to run one by name. A lib's entries reach the apps that depend on
  it, and an app's own entry of the same name wins. macOS builds sign every executable the app carries, in `bin/` and
  in the carried server, found by its Mach-O header rather than its name, so one a package ships without an extension
  passes Developer ID signing and notarization too. The image does not read `bin`: it still installs through `docker`.

  `build-desktop` of a target that carries its server now warns when the image runs `docker` steps (or the app writes
  its own Dockerfile) and the app carries no `bin`, since the carried server runs none of those steps.

- ccf2ae2: `desktop.server: { omit }` carries the desktop app's server without packages only the image needs

  `native: { desktop: { server: { omit: ["rclnodejs"] } } }` carries the server as `server: true` does, minus the named
  packages and whatever only they pull in: an addon tied to the image's system (a ROS install), or code only a process
  the desktop app never starts loads. The image's `package.json` keeps them, `externalLibs` included; the desktop
  server's `package.json`, its `bun install --production` and the addon check do not see them. A package another
  dependency still installs stops the build, naming the dependents, and the targets that carry one build's server must
  omit the same packages.

- ccf2ae2: A desktop app's server reads the files the user picks, with no copy and no path in the page

  `filePicker.pickFiles({ forServer: true })` (also `pickDirectory` and `saveFile`; `filePicker` is now exported from
  `akanjs/client/native`) copies nothing on the desktop, whatever the file's size: its FileRefs serve the originals,
  and each result carries a grant. The server exchanges the grant with `NativeFile.resolve(grant, "read" | "write" |
"folder")` from `akanjs/server`, or `NativeFile.resolveIn(folderGrant, relative)`. The carried server asks the shell
  that showed the dialog over its IPC channel, so it reaches what the user picked and nothing else; a debug build
  that carries its server does the same. Behind a dev build without one, `akan start` checks the grant's signature
  instead, in `operationMode` local only. A phone or the web refuses `forServer`.

  `resolveIn` judges a relative path by where it lands once the links on it are resolved — through its nearest existing
  folder when the file is about to be written — so a link inside the granted folder cannot take it elsewhere, and a
  dangling link is refused. A name that starts with two dots (`..cache/x`) is inside the folder, not above it.

- ccf2ae2: `akan build-desktop --installer true` on Linux adds an AppImage

  The app folder gains an `AppRun`, a `.desktop` entry naming the app's icon and its `deepLinks.schemes`, and a 256px icon,
  and is packed with `mksquashfs` behind the AppImage type 2 runtime, pinned to a dated release and checked by its
  digest. The AppImage needs only the WebKitGTK 4.1 and GTK 3 the folder already needs, and runs without FUSE through
  `--appimage-extract-and-run`. It runs from a read-only image, so the updates plugin cannot replace it: an app with
  `updates` is warned to publish a new AppImage for each release.

- ccf2ae2: A macOS desktop release can be downloaded: Developer ID signing, the hardened runtime, notarization and a dmg

  `akan build-desktop` signs with a Developer ID when `AKAN_NATIVE_MACOS_IDENTITY` names one in a keychain, or
  `AKAN_NATIVE_MACOS_CERTIFICATE` + `_CERTIFICATE_PASSWORD` a `.p12` (imported into a keychain made for the build and
  deleted after it, for CI). Every Mach-O file is signed inside out with the hardened runtime and a secure timestamp, and
  the executable gets Bun's JIT entitlements plus the camera's or microphone's when a usage text asks for them;
  `native.desktop.entitlements` adds the app's own. With `AKAN_NATIVE_MACOS_NOTARY_KEY` + `_KEY_ID` + `_ISSUER` (an App
  Store Connect API key) or `_NOTARY_PROFILE`, the app is notarized, stapled and checked with `spctl`.
  `--installer true` on macOS adds a dmg with an Applications link, signed, notarized and stapled the same way.
  `publish-update` signs a macOS release with the same identity, since the updater checks the installed app's signature.
  A release that is not signed with a Developer ID, or not notarized, warns that Gatekeeper blocks a downloaded copy.

- ccf2ae2: A native platform section takes its own `indexPath`

  `ios.indexPath`, `android.indexPath` and `desktop.indexPath` win over the section's (or the target's) `indexPath` on
  that platform, so one target opens the phones on `/mobile` and the desktop app on `/` with no `--target`. It moves
  both the dev build's first page and the `indexPath` a release bundle carries.

- ccf2ae2: Mobile apps build and run on `@akanjs/native` instead of Capacitor.

  The runtime ships inside `akanjs` (vendored, not published on its own), so an app installs nothing extra for it.
  It generates each target's native projects under `.akan/native/<target>/build/<platform>` and loads the web
  root it assembles in `.akan/native/<target>/web` from the production CSR build — nothing native is committed.
  - **Configuration (`akan.config.ts`).** A `native` section, and each of its `targets`, takes `appName`, `appId`,
    `fileName`, `version`, `buildNum`, `basePath`, `indexPath`, `icon`, `splash`, `permissions`, `plugins` (builtin
    ids such as `iap`), `deepLinks`, `ios.{infoPlist, entitlements, files}` and
    `android.{manifest, application, activity, googleServices, files}`; a target overrides the section field by field.
    `files` maps where a file lands (a path in the iOS app bundle, `res/<type>/<file>` or `assets/<path>` on Android)
    to its source. A Capacitor-era key fails, naming the keys the section takes.
  - **Plugins declare, they do not edit projects.** `AkanPlugin.native` names the permission it serves and what the
    target then needs: native plugins, usage texts, plist and entitlement entries, Android permissions and features.
    It replaces `capacitor.configureNative`, `editIosAppDelegate` and `runtimePackages`. A release build names each
    plugin's default permissions as its capabilities.
  - **Commands.** `build-`, `start-` and `release-ios|android` go through the runtime. `start-*` follows `akan start`
    (it refuses when no dev server answers), runs one target at a time and takes `--device` (and `--team`/`-T` on
    iOS); `--release` runs a release build of its own bundle. `release-ios` takes `--team` and `--ad-hoc`;
    `release-android` builds an `.aab` by default (`--assemble-type apk` for an `.apk`), signed from
    `MYAPP_RELEASE_STORE_FILE`, `MYAPP_RELEASE_STORE_PASSWORD` and `MYAPP_RELEASE_KEY_ALIAS` (plus
    `MYAPP_RELEASE_KEY_PASSWORD` when the key has its own), which it checks before anything builds. `build-*` take
    `--debug`, and
    `akan doctor --ios` adds the native toolchain checks.
  - **Pages.** `akanjs/client/native` wraps the native plugins a page uses, and `isNativeApp()` is true only inside
    a shell. `Device` reads the runtime's device plugin and safe-area variables, `storage` the shell's preferences,
    and the new `secretStorage` keeps the JWT and refresh tokens in the OS credential store (cleared on the first
    launch after a reinstall). `useCamera` is one hook — the native sheet asks camera or library and answers an
    upright JPEG data URL — and `useGeoLocation` answers the flat native position. A native release bundle opened at
    `/` starts on its target's home, and a target opened in a browser is a web device.

  **Breaking, with a migration path.**
  - Delete the app's `ios/`, `android/`, `mobile/` folders and `capacitor.config.*`: `akan sync`, `akan doctor` and
    `akan quality scan` now refuse them in an app root and say why.
  - Move Capacitor settings to the keys above; `google-services.json` goes to `native.android.googleServices`, and
    `GoogleService-Info.plist` is no longer needed.
  - Removed: `-g/--regenerate`, `--open`, `--allow-provisioning-updates`, `configure-app`, `codepush`,
    `release-source`, `capacitor.base.config`, `useContact`, `useCodepush`, the native path of `useSpeech`, and every
    `@capacitor/*`, `@capacitor-community/*`, `@capgo/*`, `capacitor-plugin-safe-area`, `cordova-plugin-purchase`
    and `@trapezedev/project` dependency — `akanjs` no longer lists them as peers.
  - `baseSt` drops `deviceToken`; the notification store owns it.

- ccf2ae2: `native` in `akan.config.ts` replaces `mobile`, with each platform's settings in a section of its own

  **Breaking:** `mobile` is gone with no fallback; a config that still has it, or a key that moved, stops and names the
  new place. `native` and each of `native.targets` take the same fields, a target merging objects key by key and
  replacing lists and every other value, and without `targets` the app has one target, `default`. The next `akan start`
  removes the old `.akan/mobile`.

  The agent guide `akan agent install` writes now covers native apps: the `native` section, the `start-*` / `build-*`
  commands and updates, with the full contract in the `runtimeRule` guideline.

  | Before                                                                             | Now                                                                                                                                   |
  | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
  | `mobile`                                                                           | `native`                                                                                                                              |
  | `mobile.native.X`, `targets.<t>.native.X` (`plugins`, `ios`, `android`, `desktop`) | `native.X`, `native.targets.<t>.X`                                                                                                    |
  | `native.push.android`                                                              | `android.push`                                                                                                                        |
  | `native.privacy`                                                                   | `ios.privacy`                                                                                                                         |
  | `assets.icon`, `assets.splash`                                                     | `icon`, `splash`                                                                                                                      |
  | `files["ios/<path>"]`                                                              | `ios.files["<path>"]`                                                                                                                 |
  | `files["android/res/…"]`, `files["android/assets/…"]`                              | `android.files["res/…"]`, `android.files["assets/…"]`                                                                                 |
  | `deepLinks.ios.teamId`                                                             | `ios.teamId`                                                                                                                          |
  | `deepLinks.android.sha256CertFingerprints`                                         | `android.sha256CertFingerprints`                                                                                                      |
  | `indexPath` on a target only                                                       | on `native` too, inherited by every target                                                                                            |
  | root and target `plugins` joined, Android XML lists appended                       | the target's list replaces                                                                                                            |
  | `.akan/mobile/<target>/native/<platform>`                                          | `.akan/native/<target>/build/<platform>`                                                                                              |
  | `.akan/mobile/<target>/{dev,updates,web,bin}`                                      | `.akan/native/<target>/{dev,updates,web,bin}`                                                                                         |
  | `AkanMobileConfig`, `AkanMobileTargetConfig`                                       | `AkanNativeAppConfig` (resolved: `AkanNativeAppResult`), `AkanNativeTarget`; `AkanNativeSettings` is what `native` and a target share |
  | `AkanMobileUpdatesConfig`, `AkanMobileAppId`, `AkanMobileTargetDeepLinks`          | `AkanNativeUpdatesConfig`, `AkanNativeAppId`, `AkanNativeDeepLinks`                                                                   |
  | `AkanMobileNativeConfig`                                                           | `AkanNativeIosConfig`, `AkanNativeAndroidConfig`, `AkanNativeDesktopConfig`                                                           |
  | `AkanMobileTargetAssets`, `AkanMobileTargetFiles`                                  | removed: `icon`, `splash` and each platform's `files`                                                                                 |
  | `MobilePermission`, `MobileEnv`, `AppConfigResult.mobile`                          | `NativePermission`, `NativeEnv`, `AppConfigResult.native`                                                                             |

- 5f53462: `akan subspace upload-env <name>` sends one subspace's env to the cloud workspace it deploys from

  A subspace's `env/` values were the one thing the mirror had no way to move. Push holds them back and pull
  leaves them alone — deliberately, because the values belong to the repo that deploys — so getting a changed
  value into a customer's deployment meant running `akan upload-env` from somewhere that had both the values and
  that customer's `AKAN_WORKSPACE_ID`, which is nowhere: a workspace has every customer's values and exactly one
  id, its own.

  `SubspaceDeclaration` now carries an optional `workspaceId`, the cloud workspace that subspace deploys from,
  and `akan subspace upload-env <name>` uploads against it. `akan.subspace.ts` is a workspace-only entry that no
  push ever ships, so declaring every customer's id there puts none of them in a customer's repo.

  What is uploaded is the slice a push ships — the declared apps, the libraries their closure pulls in, and those
  apps' `secrets` globs — and nothing else. The whole workspace would be the simpler thing to send, and it is the
  wrong one: an env archive is replaced whole on arrival, so one customer's cloud workspace would end up holding
  every other customer's secrets. `CloudRunner.gatherEnvFiles` takes that scope and an archive path (the slice
  lands in `local/env.<name>.tar`, never over the full `local/env.tar`), while the `akan:secrets` block it
  maintains in the root `.gitignore` keeps being written from every app in the workspace — narrowing that file to
  one slice would silently un-ignore every other app's secrets.

  Because the upload replaces an archive in a repo you are not standing in, three things are refused rather than
  guessed: a subspace with no `workspaceId`, a subspace declaring this workspace's own id (a slice uploaded there
  would leave the workspace's next `download-env` short of every other app), and two subspaces declaring the same
  id. The command asks for confirmation before it replaces anything, naming the subspace and the cloud workspace;
  `-F, --force` skips the question, and with no terminal to ask in the command refuses instead of assuming yes.
  (`-f` is already `--format` and `-y` already `--verify`.)

  The direction is one-way on purpose. There is no `subspace download-env`: it would write a customer's values
  over the workspace's own copies, and which of the two is right is not something a command can know.

- ccf2ae2: `trustedDependencies` in `akan.config.ts` names the packages whose install scripts run where the app is installed

  `bun install --production` skips every dependency's install and postinstall scripts unless the package is trusted, so
  a native addon that builds itself at install time (one that ships no prebuilds) reached the image unbuilt and failed
  at its first call. An app or a lib now lists those packages in `trustedDependencies`; the built `package.json`
  carries the list, and both the image and a desktop app's server run their scripts. A lib's list reaches every app.

- ccf2ae2: Three grit rules keep app and lib code off the browser APIs that behave differently inside a native app, and each
  message names what to use instead.
  - `no-document-cookie` (error): an `app://localhost` page on iOS, macOS and Linux keeps no cookies, so
    `document.cookie` reads empty and drops writes in the app. Use `getCookie` / `setCookie` / `removeCookie` from
    `akanjs/client`.
  - `no-web-storage` (error): `localStorage` / `sessionStorage` work in the shells but bypass the store akanjs picks
    per platform and throw during SSR. Use `storage`, or `secretStorage` for credentials, from `akanjs/client`.
  - `no-web-only-api-outside-webkit` (warning): `navigator.share` / `canShare`, `navigator.serviceWorker`,
    `Notification.requestPermission` / `.permission`, `navigator.geolocation` and `navigator.vibrate` belong in a
    `webkit/` hook that branches on `isNativeApp()`.

  The first two apply to `apps/**` and `libs/**` outside tests, the third to the same files outside `webkit/`.

  **Breaking for a workspace that reads Web Storage or cookies directly:** `akan lint` now fails there. Move the
  call to the `akanjs/client` helpers, or keep it with `// biome-ignore lint/plugin: <reason>`.

- ccf2ae2: A Windows desktop release is signed with Authenticode

  With `AKAN_NATIVE_WINDOWS_CERTIFICATE` + `_CERTIFICATE_PASSWORD` (a `.pfx`), `AKAN_NATIVE_WINDOWS_THUMBPRINT` (a
  certificate in the store) or `AKAN_NATIVE_WINDOWS_SIGN_COMMAND` (a JSON array run once per file with `{file}`, for Azure
  Trusted Signing or a cloud HSM), `akan build-desktop` signs every PE file of the app — the executable, its DLL, the
  server's addons and `bin` — SHA-256 with an RFC 3161 timestamp (`AKAN_NATIVE_WINDOWS_TIMESTAMP_URL`), and verifies them.
  `--installer` signs the setup program and, through makensis's `!uninstfinalize`, the uninstaller it writes; the
  settings reach the signer through the environment only. `publish-update` signs a Windows release the same way, and an
  unsigned release build warns that SmartScreen flags a downloaded copy.

### Patch Changes

- 5f53462: fix(tunnel): reach the tunnel control plane at its real path, and report the status instead of parsing the error page

  `akan tunnel` and `akan start --share` could not open a share at all: `CloudApi` called `/api/requestTunnel`,
  `/api/tunnelListInSelf` and `/api/revokeTunnel`, none of which exist. An endpoint's path carries the model's
  refName — `fetch.serializer.ts` takes it from `sliceCls.srv.cnst?.refName` — so every database module's endpoints
  sit under a segment of their own and the service modules beside them do not. `tunnel` is a database module; its
  neighbours in the same file, `uploadEnv` and `getRemoteSelf`, belong to the `_cloud` service module and have no
  `cnst` to take a prefix from. The three paths now carry `/tunnel/`, with a note saying why they differ from the
  methods above them.

  **The 404 was invisible, which is the more expensive half.** `HttpClient.get` and `post` called `response.json()`
  without looking at `response.ok`, so the control plane's HTML error page reached the user as
  `JSON Parse error: Unrecognized token '<'` — a parse error where the status line had already said `404 Not Found`.
  Both now read the status first and throw with it, matching `getFile`, which has always done so.

  Three failures were being swallowed the same way and now surface:
  - `uploadEnv` returned the parsed error body, which is a truthy object, so **a failed env upload reported success**
    and the project went on to build against env that never arrived.
  - `getRemoteSelf` and `getRemoteAuthToken` are written to catch and answer `null`; with nothing thrown they
    answered an error object instead.
  - `refreshAuthToken` fed a rejected response straight into `toAccessToken`, minting a token from it.

- ccf2ae2: fix: a dev server whose replica crash-loops reports it at once

  When an app's `init` threw at every boot, the gateway gave up on the replica and waited for a code change, but the dev
  host kept reporting the app as starting: `akan start` showed no reason and held its next wave of apps for 180 s, and
  `akan start-desktop` waited 180 s before it gave up. The host now reports the app `failed` with the gateway's message
  as soon as it gives up; `akan start` keeps running and shows the app ready again after the fix is saved.

- ccf2ae2: A CSR page or layout whose async render throws says so, a cached page whose layout redirected renders again, and a
  dev client module that imports a macro builds.
  - An async render that rejected used to leave its layer blank with nothing in the console, since the promise's
    failure was dropped. It is now logged with the stack and the layer it belongs to (`render of page 2 of
/:lang/home failed: …`).
  - `akan:debug:frame` takes `memory` besides `1`: the frame trace goes to `window.__AKAN_FRAME_TRACE__` (the last
    2000 events) instead of the console. A native dev build mirrors each console call over the bridge, which slows the
    frame enough to hide a timing bug; `memory` does not. Async page and layout renders add `layer.render`,
    `layer.settle` and `layer.fail` events.
  - A cached page whose layout redirected renders that layout again when it is back on screen. Signed out, a
    layout that sends the person to the sign-in page kept its empty result, so the page stayed blank after the sign-in
    brought them back (a native app opens its home first, so it always did). A render that issued a redirect while it
    ran is now rerun the next time its page becomes current; `router.redirectCount()` is what it compares.
  - `window.__AKAN_DUMP_FRAME__()` reports the frame's location, stack and phase and every recent async page and
    layout render: settled or pending, still awaited, drawn. It records only the latest state, so it does not change
    the timing a trace would.
  - `akan start` no longer fails a dev client build with `ReferenceError: __akanMeta is not defined` when a file
    imports a macro (`useClient.ts`'s `with { type: "macro" }`) whose modules read `import.meta` at the top level.
    Bun applied the dev build's `import.meta` rewrite to the macro's modules too, and ran them where nothing declared
    the rewritten name; such a file now has its macros run by a build of its own first.

- ccf2ae2: A native dev build's API calls and sockets go through the dev gateway, so a phone on the same network — or the
  simulator, the emulator and a desktop app — reaches `akan start` without a reversed port.
  - A page the gateway served calls its own origin: `getEnv().serverHttpUri` is `<page origin><api prefix>` and the
    websocket follows it, unless `AKAN_PUBLIC_SERVER_URL` names a server. A release build is unchanged.
  - The iOS, Android and desktop hosts carry the method, the body and the request headers, `authorization`
    included, to the gateway; the gateway relays the app's `<prefix><websocketPrefix>` socket. Android hands the
    host no request body, so a call that carries one goes to the gateway's `http://localhost` origin directly and
    the server answers its CORS.
  - A desktop dev build opens the target's start page instead of `/`, and builds when the web root has no
    `index.html` yet.
  - `NativeWebDir` lists the web root in `/`-separated paths on Windows too.

- ccf2ae2: A native app can sign in through the system browser and hear the callback on every desktop OS.
  - `akanjs/client/native` exports `authSession` and its `AuthSessionApi` type, the runtime's system-browser sign-in,
    and `isNativeShell()`, true in any native shell; `isNativeApp()` stays iOS and Android only.
  - `getServerOrigin()` in `akanjs/base` is the server's origin as a browser outside the page opens it. For a page the
    native dev gateway served, that is the dev server (`http://localhost:<dev port>`), not the app origin the page
    calls; otherwise it is the origin of `getEnv().serverHttpUri`.
  - A native dev build on Android reverses the dev server's port as well as the gateway's, so a browser on the device
    reaches it.
  - A target with `deepLinks.schemes` ships `single-instance`. Windows and Linux open a link by starting the app again,
    and the hand-over is how the link reaches the running app. A second launch of such an app now hands over and exits
    instead of opening a second window, and a desktop debug build keeps the release app id, so it does the same while
    the release app runs.
  - In an app with basePaths whose only target names none, `start-*` and `build-*` without `--target` ask for a basePath
    instead of opening the root, which has no CSR page.

- 3ebd8e1: fix(agent): stop a workspace's agent guide and lint config from freezing at the release that created it

  `createWorkspace` copies the whole `templates/workspaceRoot` tree — 21 `.cursor/rules/*.mdc`, `AGENTS.md`,
  `biome.json`, `tsconfig.json` — but the only maintenance path, `generateAgentRules`, rewrites three of them, and
  `akan agent install` refreshes only the `akan:agent` block inside `AGENTS.md`. Twenty-one files created, three
  maintained: everything else was a one-time copy that no framework release could ever reach. Adding one lint rule
  meant writing the same sentence into `AGENTS.md`, `.cursor/rules/lint-enforced-rules.mdc`, its `.mdc.template`,
  `AGENTS.md.template`, `biome.json`, and `biome.json.template` — and even then, no existing workspace saw it.

  Four changes, ordered by how much drift each removes.

  **Lint config now extends a config shipped in the package.** `@akanjs/devkit/biome.base.json` carries the
  formatter, the rule set, and every grit plugin registration; a workspace `biome.json` is `extends` plus its own
  `files.includes`. Biome resolves the specifier through node*modules (it does not consult the package `exports`
  map), and `plugins` paths inside an extended config resolve from the entry config's directory, so the
  `./node_modules/@akanjs/devkit/lint/*.grit`form the template already used is correct. Rule changes now reach a
workspace on`bun update`with no command to run. Two merge behaviours decided the split:`overrides`concatenate,
so the generated-file opt-out moved there from`files.includes`, which \_replaces* and would silently drop the base
  list the moment a workspace added one exclusion of its own. Because Biome moves rules between groups across minors
  (`noUnnecessaryConditions`is`nursery`at 2.4 and`suspicious`at 2.5, and the old position is a hard error), the
  base config and the Biome version travel together:`biomeBase.ts`pins the version`createWorkspace`installs
  instead of resolving`latest`.

  **The conventions body moved into the managed block.** It now ships as the `conventions` guideline and renders
  between the `akan:agent` markers, so `akan agent install` refreshes it. `AGENTS.md.template` carried a _second_,
  independently written 990-line convention guide — not a copy of the repo's 791-line one, a parallel fork — which
  became the `workspaceOnboarding` guideline. Onboarding renders only outside the framework monorepo, where it would
  otherwise double an always-loaded file for readers who are changing Akan rather than building on it. The two
  guides still overlap and would repay a merge.

  **The 20 duplicate Cursor rules are gone.** `akan.mdc` is `alwaysApply: true` plus `@AGENTS.md`, so the per-topic
  `.mdc` files were a second copy of the same rules drifting on their own schedule. This repo had all 20 and no
  `akan.mdc` at all; it now has the pointer and nothing else.

  **`akan doctor` reports drift.** The block is stamped with the `@akanjs/devkit` version that rendered it, and
  doctor warns `agent-guide-stale` (or `agent-guide-unstamped`) with `akan agent install agents-md` as the repair.

  **`repoName` no longer comes from the folder name.** `WorkspaceExecutor.fromRoot` defaulted to
  `path.basename(process.cwd())`, so every generated file that names the repo — the `AGENTS.md` title, its `- Repo:`
  line — depended on what each person called the directory they cloned into, and the committed diff never settled.
  It now resolves from the `origin` remote, falling back to the directory name when there is no git or no remote.
  `AKAN_PUBLIC_REPO_NAME` is deliberately not consulted: that is a deployment namespace (queue prefixes, cache keys,
  secret paths) which a monorepo hosting several products legitimately points elsewhere.

  Two bugs surfaced on the way. `## Validation` listed `akan quality scan` and `akan quality ssr` in a _generated_
  section — hand-added, and due to be wiped by the next install; they are in the generator's list now. And
  `no-throw-raw-error` exempted `apps/akan/env/**` by name, so `apps/minimal/env/*` failed a rule the guide said did
  not apply to `env/`; the exemption is `**/env/**`. Lint output over the whole repo is otherwise byte-identical
  before and after, and formatter output is unchanged.

  Biome itself moves to **2.5.8** in the same change, so the shared config targets the current release rather than
  freezing the ecosystem at 2.4.4 — workspaces created before this already installed a 2.5.x, and pinning backwards
  would have made adoption a downgrade. The jump adds 263 diagnostics across the monorepo, but only **32 of them are
  in `apps/` and `libs/`** (30 `noUnnecessaryConditions`, 2 `useArrayFind`) and the rest are in the framework's own
  `pkgs/`. No scope regressed from passing to failing: `akan lint minimal`, the one green scope, is still green, and
  `apps/akan`, `libs/util`, and `libs/shared` were already failing on 2.4.4 with pre-existing errors. Every grit
  plugin was re-verified against 2.5.8. `noUnnecessaryConditions` stays at `error` and now reports 220 repo-wide,
  190 of them in `pkgs/` — a real backlog, and a deliberate one to leave visible rather than downgrade to a warning.

  Existing workspaces keep working untouched — they simply stay frozen at the release that created them, which
  `akan doctor` now reports. The migration guide walks through adopting the change in four steps, only one of which
  needs a human decision.

- ccf2ae2: `akan.config.ts` reaches the native settings a store release needs, and an app keeps a different id on each store.
  - `native.android.push` (channel, `smallIcon` relative to the app folder, `color`) and `native.ios.privacy` (the iOS
    privacy manifest) pass through, per target too.
  - `native.icon` takes `{ image, backgroundColor }` and `native.splash` the runtime's `{ image, backgroundColor,
autoHide, timeout }`, besides a path.
  - `appId` is a string or one per platform — `{ ios, android, default }` — for an app whose listings already carry
    different ids. The app-link files serve each platform's own id.

- 2d8de1c: fix(build): a barrel's own export wins over the same name a star re-export brings when imports are flattened

  The `barrelImports` rewrite turns `import { X } from "pkg"` into an import of the file `X` lives in. It read a barrel
  top to bottom and kept the first file it met for each name, so in `export * from "./a"; export { X } from "./c";`
  it sent `X` to `./a` — while in JavaScript a module's own export, named or declared, shadows whatever its stars
  bring, and `import("pkg").X` is `./c`'s. A flattened import could therefore bind a different value than the
  unflattened one. Each module's own exports are now mapped before its stars are walked, which is the ES rule; a name
  two stars both bring still goes to the first. No barrel in this repository had such a name, so its builds are
  unchanged.

- c45ac6c: perf(build): bundle every route's client entries in one pass instead of one per route

  `AllRoutesBuilder` ran a `RouteClientBuilder` per route, and each one calls `Bun.build`. Entries were already
  deduplicated globally through `knownEntries` — 169 routes produced 128 client entries — but **chunk splitting is
  scoped to a single `Bun.build` invocation**, so any dependency shared by entries that landed in different
  invocations was emitted once per invocation.

  In `apps/akan` that meant four complete copies of mermaid's parser layer. Six client entries reach
  `import("mermaid")` — `pkgs/akanjs/ui/Constant/Mermaid.tsx`, `Constant/Doc.tsx`, `apps/akan/ui/ModalTests.tsx`,
  `Docs/ConstantDocsDemo.tsx`, `Docs/Mermaid.tsx`, `SampleSchema.tsx` — and they were first discovered by four
  different routes, so each pass emitted its own 32-chunk, 868KB copy. The macro payload in `lib/useClient.ts` was
  duplicated the same way.

  Discovery now runs for every route first and the collected entries go through one build. Discovery does no
  bundling and is already cached per file, so the extra pass costs almost nothing.

  |                             | before | after  |
  | --------------------------- | ------ | ------ |
  | `.akan/artifact/client`     | 26 MB  | 8.1 MB |
  | `.akan/artifact/client-ssr` | 17 MB  | 4.7 MB |
  | chunks                      | 605    | 258    |
  | mermaid copies              | 4      | 1      |
  | build time                  | 12.9s  | 10.1s  |

  Client entries stay at 128 and the emitted manifest is unchanged: same 169 `routeIds` in the same order, the same
  151 `clientManifest` keys, and the same 114 `ssrManifest.moduleMap` entries. mermaid is still reached through
  `await import(...)`, so its chunk stays lazy and out of the initial load.

  **Only the production path changes.** `AllRoutesBuilder` is constructed once, by `applicationBuildRunner` with
  `command: "build"`. Dev keeps one build per route through `incrementalBuilder`, which is what makes an incremental
  rebuild cheap, and `discoveredEntries` / `clientDepsByEntry` — consumed only there — are untouched.
  `RouteClientBuilder` takes an optional `entries` list that skips discovery; dev never passes it.

- 2d8de1c: fix(build): each reason a failed bundle gives names the file and line it points at

  `akan build` and `akan start` listed the bundler's reasons under "Bundle failed" as bare messages, so
  `Could not resolve: "./not-there"` never said which file imported it. Each reason now carries the location Bun
  reports, relative to the workspace root:

  ```
  Bundle failed
    Could not resolve: "./not-there" (apps/demo/ui/Broken.tsx:2:22)
  ```

  A reason Bun gives no location for prints as before, and a file outside the workspace keeps its absolute path. An
  error a plugin raised while loading a file names that file without a line, unless its message already names it.

- ccf2ae2: fix(dev): the incremental builder's default memory ceiling is 2GB, up from 1.2GB
  - With no `AKAN_BUILDER_MAX_RSS_MB` set and no memory limit to take a share of, `akan start` now recycles its
    builder past 2GB instead of 1.2GB. apps/akan's builder peaks near 950MB holding the SSR registry's patcher through
    a route build, and arming CSR adds a second patcher, which left 1.2GB little room above ordinary work.
  - A container limit or `AKAN_MEMORY_LIMIT` still sets the ceiling at 35% of it, and `AKAN_BUILDER_MAX_RSS_MB=0` still
    leaves the builder unbounded.

- 5f53462: fix(cli): scaffolds name their guards, and the mobile and package commands do what they say

  Guards and templates:
  - The module scaffold's slice is `{ root: Admin, get: Public, cru: Admin }` when the workspace mounts libs/shared,
    and `{ root: None, get: Public, cru: None }` — closed until you name a guard — when it does not; its sample slice
    and the sample app's `inPublic` take `init({ guards: [Public] })`. `cru: Public` is gone.
  - `akan add-mutation` / `add-slice` write `mutation(Boolean, { guards: [None] })` / `init({ guards: [None] })` and
    import `None`, and their surface step returns a review note instead of stopping as unsupported.
  - The sample app's `SignedIn` admits only a caller with an identity (`id`, or libs/shared's `self` / `me`); a guest
    carries an account object too and used to pass. `CurrentUserId` reads the same three places, and the sample's
    task fixtures sign a user in through libs/shared when it is installed. Its spec holds no assertions.
  - Every scaffolded abstract has the current shape — a title, one sentence and `## Rules` — instead of six headings
    of placeholder text: `create-module` writes `# <model> Abstract` with its guard and soft-removal rules,
    `create-service` writes `# <service> Service Abstract` and `create-scalar` `# <scalar> Abstract`, each with a
    placeholder sentence and two placeholder rules. The sample app's task, noti and workHistory abstracts state their
    real invariants instead of describing the module layout. The dead `module/__model__.abstract.md` template is
    removed.
  - `create-crud-page` imports from the module's own client (`@libs/<lib>/client` for a lib module), and
    `create-package` writes a tsconfig that extends the workspace root from any depth and references no missing file.
  - `akan add-field --default now` (and every Date default) writes a thunk, `() => dayjs()`.

  CLI and mobile:
  - iOS usage-description keys map to Apple's real Info.plist keys (`NSPhotoLibraryAddUsageDescription`,
    `NSPhotoLibraryUsageDescription`, both location-always keys) instead of `NS` + the option name.
  - A non-main server's `assetlinks.json` also lists `<appId>.debug`, so a debug build's App Links can verify.
  - `start-ios` takes `--no-allow-provisioning-updates` (short flag `-a`); every boolean option that defaults to
    `true` now accepts `--no-<name>`.
  - `akan update` installs `@akanjs/cli@<tag>`, the package that provides the `akan` binary.
  - `sync-package` reads package dependencies again (the tsconfig paths start with `./pkgs/`).
  - The quality scanner no longer recommends the nonexistent `akan compact`; `AbstractDoc.compactMinLines` is gone.
  - `--role` lists `federation`, and `--since` names its units.

- 3ebd8e1: feat(lint): enforce the client/server import boundary in both directions

  The layering was documented but nothing checked it. A `.tsx` could `import * as db from "../db"`, a `*.service.ts`
  could `import { st } from "@libs/shared/client"`, and a `*.constant.ts` could reach either side — each one a value
  edge that drags the whole opposite graph along. In the client direction that means the database driver,
  `node:crypto`, and any secret resolved from `process.env` land in the browser bundle; in the server direction it
  means React, the store, and the browser globals underneath them load into every CLI command, worker, and migration
  that touches a service. Both usually fail the build rather than failing at runtime, and the failure names a
  transitive module, never the import that caused it.

  Two rules now hold the line, symmetric by design:
  - `no-import-server-in-client.grit` runs on client files (`ui/`, `webkit/`, `page/`, `*.store.ts`, every `.tsx`) and
    bans `*.document` / `*.dictionary` / `*.service` / `*.signal` modules, `srvkit/`, package `server` entrypoints
    including `akanjs/server`, and the `db` / `srv` / `sig` / `dict` / `option` / `useServer` barrels.
  - `no-import-client-in-server.grit` runs on server files (those four suffixes plus `srvkit/`) and bans `*.store`
    modules, module components (`*.Template` / `*.Unit` / `*.Util` / `*.View` / `*.Zone`), `ui/`, `webkit/`, package
    `client` entrypoints including `akanjs/client`, and the `st` / `store` / `useClient` barrels.

  Shared files — `common/` and `*.constant.ts` — are wired into **both** overrides, so they reach neither side, which
  is what makes them safe for either to import.

  `import type` is exempt in both directions: it is erased before bundling, so it emits no edge, and a shared file
  that only needs to name a server-side type (`libs/shared/lib/summary/summary.constant.ts` names `UserFilter` from
  `user.document`) stays legal. A mixed value-and-type import is not exempt — it emits a real edge. Test files are
  excluded, as are `pkgs/akanjs/**`, which implements the boundary and is where the two graphs legitimately meet.

  Both rules land green: no `apps/**` or `libs/**` file crosses the boundary today, so this is a ratchet, not a
  migration.

- 2d8de1c: fix(cloud): an `akan` command started while another is refreshing the cloud session waits for it

  A command that read `~/.akan/config.json` while another process was mid-refresh saw the session with its refresh
  token already taken and went ahead without signing in. It now waits for that refresh under the same lock and uses the
  session it stored.

- 2d8de1c: fix(cloud): a cloud session in its last hour is refreshed, once across every running `akan` process

  A stored cloud session within an hour of expiry, or past it, was treated as signed out: nothing ever called the
  refresh endpoint, so `akan login` reopened the browser about once a week and `akan tunnel` answered a raw 401 in
  that window. Every command that reaches the cloud — `login`, `upload-env`, `download-env`, `tunnel` and
  `start --share` — now refreshes such a session before using it, and `akan login` only opens the browser when the
  refresh fails.

  The refresh is written for a cloud that rotates the refresh token on every use and treats a second use as theft,
  revoking every session of the account, browser included:
  - It runs under a lock beside `~/.akan/config.json`, held across CLI processes, and re-reads the file once it has
    the lock, so of two commands started together only one refreshes and the other uses its result. A lock whose
    holder has exited is taken over; one whose holder is still running is waited for, and a refresh is never made
    without it.
  - The refresh token leaves the file before it is sent, and the new pair is written before it is used. A command
    killed mid-refresh, or a refresh that fails, therefore leaves no token that could be presented a second time;
    the cost is one browser sign-in.
  - Every other write to the file (hosts, remote env servers, test targets) re-reads under the same lock, so none can
    put back a token that was rotated away, and the file is replaced atomically with mode 0600, so a concurrent
    reader never sees half of it.

- 8c31d54: fix: `akan code` says when compaction failed, leaves the Claude Code-sized buffer, and resolves its default model

  **A failed compaction read as a successful one.** The engine reports a compaction that failed or was cancelled on
  the same `compaction_end` event as one that worked, with `errorMessage` and `aborted` beside the reason. The wire
  kept only the reason, so every end printed "Compacted the conversation" — including an automatic compaction that
  had failed, which nobody else reports, leaving the next sign of it an overflow error turns later. The `compaction`
  frame now carries `error` and `aborted`, and the transcript prints the engine's own sentence as a warning, or
  "Compaction cancelled.". A failed `/compact` still reports once, through the caller it threw to.

  **The buffer is 32,768 tokens, up from the engine's 16,384.** On a million-token window that moves the threshold
  from 98.4% to 96.7% — where Claude Code compacts. The reserve is all the room the response at the threshold gets
  (the request clamps its output to the window less the prompt less 4,096), so at 16k a reasoning model ran out
  mid-thought there and the recovery re-sent a near-full window to retry. It is also the summary's output cap at 80%.
  The small-window warning now reads the settings the session actually runs with rather than the engine's defaults.

  **The default model is `deepseek/deepseek-flash`.** `deepseek-v4-flash` is gone from both the engine's catalogue
  and DeepSeek's own model list, so the default resolved to nothing and `akan code` silently ran on whichever model
  sorted first among those with a key.

- 5f53462: fix(console): a production `akan console` brings services up and starts no schedule

  The `console.js` an `akan build` writes never marked its process as a console, so `server.start()` took the replica
  branch: it registered every `interval` / `cron` / queue worker, ran every internal `init()`, and opened the log
  transport — a second scheduler inside a running deployment. The shim now marks the process before it loads the
  server, the same way `akan console` does in development, so a console runs service and adaptor `onInit` and nothing
  the internals schedule.

  `assertAkanConsoleAllowed()` was handed `server.env`, which carries neither `environment` nor `operationMode`, so it
  effectively checked `NODE_ENV` alone. Called with no argument it now reads the deployment from `AKAN_PUBLIC_ENV` /
  `AKAN_PUBLIC_OPERATION_MODE` (deriving the mode the way `getEnv()` does): a `main` environment, a `cloud` or `edge`
  operation mode, or `NODE_ENV=production` refuses the console unless `AKAN_CONSOLE=1`.

- ccf2ae2: fix(dev): a CSR dev save reaches the open tabs before `app.js` is rewritten, and a tab opened in between boots once

  A dev CSR save used to rewrite the whole `app.js` before telling the open tabs about the patch, although only a tab
  that boots later needs it. The patch is now announced first and `app.js` follows. The manifest records which
  generation `app.js` holds (`appGeneration`), and the server holds a booting tab's `app.js?g=N` for up to two seconds
  until the file holds `N`, instead of booting it one generation behind and reloading it again. A build that died in
  that gap leaves `app.js` behind; the next update rewrites it even when nothing else changed.

- ccf2ae2: perf(dev): a CSR patch reaches the tabs before its module files and graph.json are written

  The dev registry announced a patch only after writing each changed module's file and the whole `graph.json`, which
  only the next build reads. The patch file and the manifest now go first, and the rest follows the announcement; a
  build that dies in between recompiles those files on its next run, since their mtimes no longer match the graph. The
  dev entry also stopped parsing every page with TypeScript on each save to see whether its default export is async:
  the result is kept per file until the file changes. On apps/akan a component save now reaches the tabs 72ms after the
  builder picks it up, down from about 200ms.

- ccf2ae2: perf(dev): a CSR dev save is patched by the resident builder, without spawning a build worker
  - The dev builder keeps the CSR registry's graph, manifest and module factories in memory and compiles a save itself.
    A save no longer pays for a build worker's spawn and imports (about 130ms on minimal) or a pass over every module
    file, and `app.js` is rebuilt from memory after the patch is announced.
  - A save that needs a whole-app build still goes to a build worker, which exits and returns its memory: a first build,
    a config or signal/dictionary change, a new npm module, and an import no recorded resolution answers.
  - The builder works in two lanes. A save's codegen and CSR patch run in one, and the file watcher waits only for it;
    build workers, route builds and client-entry discovery run in the other, where a batch queued behind another folds
    into it. Consecutive saves no longer wait behind each other's pages and css builds, and css now builds before pages.
  - `AKAN_DEV_CSR_PATCHER=off` sends every CSR save to a build worker as before. A builder that dies mid-patch turns the
    patcher off until the dev server next replaces its builder and backend together (a config, signal or dictionary
    change), and says so.

- 69f7178: fix(css): fail the build on a stylesheet import that resolves to nothing, and let a lib own its design tokens

  Two halves of the same problem, reported together. An `@import` the pipeline could not resolve was allowed to
  produce nothing, and a lib had nowhere to declare the colours its own components pin — so the workaround was to
  copy one vendor palette into every app's stylesheet, where a single missed import broke that app alone, silently.
  Since vocabulary closure (`@theme { --color-*: initial }`) makes a component whose token declaration never
  arrived render unstyled rather than wrong, the quiet half is the dangerous one.

  **Every specifier is verified, path-shaped ones included.** `@import "./missing.css"` and
  `@import "../../../libs/shared/ui/brand.css"` used to be turned into a path without asking whether a file was
  there, surfacing later as a bare `ENOENT` that names no importer — or, in the dev server, as one log line while
  the previous CSS kept serving. They now raise the same `[css] failed to resolve stylesheet import "…" from …`
  error a bare specifier already did, naming the path that was tried.

  **A package subpath resolves literally or not at all.** `@import "@libs/shared/ui/brand.css"` fell back to the
  package's own `style` entry (`pkg.exports["."].style`, `pkg.style`, `index.css`) when the subpath was not in
  `exports` — loading a _different_ stylesheet than the author asked for and reporting success. The fallback now
  applies only to the bare package name.

  **`libs/<lib>/ui/tokens.css` is the one CSS file a lib owns.** Plain `:root` custom properties for colours pinned
  by someone else's brand guide — Kakao `#fee500`, Naver `#1ec800` — or by a fixed surface. Every app whose page
  graph reaches that lib compiles the file automatically, ordered ahead of the app's own stylesheets so the app
  stays the last word on any variable both declare. Nothing is imported by hand and adding an app cannot forget it.
  Reference them as `bg-[var(--kakao)]`, which `no-arbitrary-color` allows by design; `@theme` extensions stay in
  the app stylesheet, because the colour vocabulary is closed per stylesheet.

  **A stylesheet under `page/` that no route imports now warns.** It compiles to nothing and reports success, which
  reads exactly like an empty theme — the failure the two fixes above cannot see, because nothing ever asked for
  the file.

  **An `@import` that resolved, was read, and still contributed nothing now warns twice over.** Custom properties
  declared outside `@theme` pass through Tailwind verbatim, so a stylesheet whose every declaration is missing from
  the output did not make it in, whatever dropped it — the last shape of this bug that no check upstream of the
  output can see. The compiled text is checked per compiled stylesheet, and the written asset is checked again
  against the imports of its own base path, because those are two different places a declaration can go missing: a
  build that ships a token to the CSR bundle and not to `styles/<base>-<hash>.css` renders unstyled on a
  server-rendered page while looking correct in the browser bundle. Each resolution also logs at `verbose` with the
  specifier, the importer, the resolved path, and the byte count.

  A name that survives only because something else declares it — an app overriding a lib token, which is the
  ordering this release introduces — keeps the check quiet: the warning fires only when _no_ declaration of the
  imported file's own names is present anywhere in the asset.

- 22aa04f: fix(devkit): stop a labelled tuple type from wiping every variant out of the build

  Since arbitrary variants were kept whole, a candidate could open with `[`, which also made every
  labelled tuple type in the tree look like a Tailwind arbitrary property —
  `[key: string, make: () => unknown]` in `constant/getDefault.ts`,
  `[setQueryArgs: (...) => QueryArgs, options?: FetchPolicy]` in `store/action.ts`. Tailwind compiled each
  into a rule whose declaration was TypeScript, and the lightningcss pass in `optimize()` could not parse
  it. Its error recovery does not stop at the offending rule: on `apps/minimal` it took 33KB of the
  stylesheet with it, and what it took was **every variant** — no `hover:`, no `focus-visible:`, no
  `disabled:`, no `sm:`/`md:`, no `dark:`, in a build that reported no error.

  What that looked like: buttons and badges with no hover or press feedback, inputs with the browser's
  own blue focus ring because `focus-visible:outline-none` was gone, a Switch whose knob never moved, a
  Tooltip that never appeared, a Popconfirm that lost its offset, and modals stretched to full width with
  their `sm:`/`md:` sizing missing. All of it from two type annotations.

  Brackets in a candidate may no longer contain whitespace. Tailwind spells a space in an arbitrary value
  `_`, so nothing legitimate is lost — `[&_td]:px-3` and `[&>*]:gap-2` still scan whole — while a tuple
  type, which always has a space after its `:`, no longer reaches the compiler. The cache version is
  bumped so extractions cached under the old pattern are re-read.

- 5f53462: `akan start` sizes its boot wave against the machine instead of always booting one app at a time.
  - With no `--concurrency`, the wave is `min(apps, half the memory budget / ~1.8GB per app, cores / 4)` and never
    below one, so a laptop boots its apps together while a small container still staggers them — which is the case
    the old default of 1 existed for. 1.8GB is a cold boot's peak: the SSR registry's boot build adds a build worker
    to every boot, and apps/akan's whole dev host peaks at about 1.76GB.
  - The next wave starts once each app of the previous one serves and its builder's boot builds have settled — the SSR
    registry's, and CSR's when `AKAN_DEV_CSR_REBUILD=1` arms it — or 30 seconds after it serves. The app shows as ready,
    and `--open` opens it, as soon as it serves.
  - The memory budget is the smaller of the host's RAM and `AKAN_MEMORY_LIMIT` / the cgroup limit. `os.freemem()` is
    not consulted: it counts free pages rather than reclaimable ones and reports ~0.3GB on an idle 48GB laptop, which
    would pin every machine to one app at a time.
  - The session prints the wave size and what set it, so a boot that still waits app by app says why.
  - `--concurrency <n>` is unchanged as an override and is clamped to the number of apps selected.

- ccf2ae2: feat(dev): a dev save now says where its HMR latency went
  - Each save carries epoch-ms marks from the file watcher to the page: the first fs event and the watcher's flush,
    the builder picking the batch up, the build worker's spawn, start and imports, the update on disk, the send, the
    backend's broadcast, and the page receiving and applying it. The page keeps the last 64 in `__AKAN_HMR_TRACES__`.
  - `AKAN_DEV_WATCH_DEBOUNCE_MS` sets how long the watcher collects changes before it hands a batch over.

- ccf2ae2: The dev module registries load packages that used to take the whole vendor file down with them
  - A module that reads `import.meta` (jotai's and zustand's ESM builds) no longer makes the vendor file a SyntaxError:
    `import.meta` is the module's own `{ url }`, as in a browser module, with no `env`, so an `import.meta.env` check
    branches as it does in the ESM bundle. `import.meta.url` is an http URL instead of this machine's `file://` path.
  - A package esbuild already bundled (the `@mermaid-js/parser` chunks) keeps its own `__reExport` / `__toESM` helpers
    instead of stopping the registry build, and a package file's `#!` line no longer breaks its vendor file.
  - A file the browser build tree-shook away (vfile, behind a side-effect-free barrel) resolves its imports with the
    browser condition, and a package `browser` field mapping a file or a module to `false` gives an empty module;
    neither reaches a Node built-in stub that throws at startup.
  - Every module factory is parsed as a classic script before it is written. A package file that cannot be one (a
    top-level await, or anything else a script cannot hold) is left out and named in the dev log, and requiring it
    throws why, where it used to fail the whole registry or drop every module of its vendor file in the browser; app
    code that cannot be one still fails the build. A registry built before this rebuilds once.

- 2d8de1c: fix(start): a route whose client code fails to bundle says why

  `akan start` bundles a route's client components the first time the route is requested. When the bundler refused
  them — an import that does not resolve, a syntax error — the builder reported only the bundler's own message,
  "Bundle failed", in the request's error, the build status and the dev log alike. It now lists the bundler's reasons
  under it, the way `akan build` and the rest of the dev build already did:

  ```
  Bundle failed
    Could not resolve: "./not-there" (apps/demo/ui/Broken.tsx:2:22)
  ```

- 69f7178: fix(dev): `akan start` is the dev server even when the environment says `NODE_ENV=production`

  An ambient `NODE_ENV=production` turned every route of the dev server into a 500:

  ```
  [SSR] render failed scope=/en/: [SSR] route /:lang missing from production artifact — rebuild with `akan build` to include it
  ```

  `WebRouter` picked its mode from `NODE_ENV` alone, so it installed the production route cache — the one whose
  `buildRoute` throws because `akan build` was supposed to have written a routes manifest already. A dev artifact
  never has one, so nothing could render, and the same ambient value also sent the gateway's runtime directory to
  `<workspace>/runtime` and baked production React into the dev bundles.

  The value does not have to be exported to arrive: Bun auto-loads the workspace `.env`, so a `NODE_ENV=production`
  line in a downloaded env file reaches the CLI while `env | grep NODE_ENV` in the shell stays empty. A CI image
  default or a container base image does the same.

  **The command now outranks the environment.** `akan start` pins `NODE_ENV=development` for the processes it
  spawns and for the in-process builder that bakes the value into dev bundles; `AkanApp` resolves a child's
  `NODE_ENV` from `AKAN_COMMAND_TYPE` before falling back to the inherited value; and `WebRouter` refuses the
  production branch outright while dev-hosted, warning once that it did rather than failing every request. Running
  a built artifact (`bun main.js`, Docker) is untouched — it carries no command type and keeps honouring
  `NODE_ENV`.

- bf27773: fix(cli): stop `akan start` from leaving the terminal in raw mode, which killed Ctrl+C

  A dev server that had been running for a few minutes stopped responding to Ctrl+C. The cause was not
  signal handling — the terminal had been left in **raw mode**, so with `isig` off the tty never turned
  `^C` into SIGINT at all. `kill -INT <pid>` still ended the process instantly, which is the tell.

  A Bun child snapshots the controlling terminal's termios when it is spawned and writes that snapshot
  back when it exits. ora's `discardStdin` holds the terminal raw for as long as a spinner runs, and the
  dev host spawns the builder and the backend under the "Preparing backend..." spinner — so those
  children snapshot a raw terminal. The spinner then restores it and Ctrl+C works, which is why a fresh
  `akan start` behaved. The first dev-host recycle (an `akan.config.ts` change, or regenerated runtime
  metadata such as `dict.ts` / `sig.ts`) SIGTERMs the builder, and its exit writes the stale raw termios
  back over a terminal nobody restores again. `Spinner` no longer takes stdin.

  Two nearby hazards with the same symptom are fixed as well.

  `Spinner` refuses to animate against a tty that reports **0 columns** — an unsized pty, which CI
  runners, `expect`/`script` harnesses and some detached panes produce. ora sizes its clear loop as
  `ceil(lineWidth / stream.columns)`, so zero made it `Infinity`: measured 750MB of cursor moves and
  8.7GB RSS inside a minute, in a loop past the point where SIGINT or SIGTERM could be handled, leaving
  SIGKILL as the only way out. Such a terminal now gets plain lines.

  `akan start`'s local-database teardown no longer hangs the exit. Registering a SIGINT listener
  replaces the kernel's "terminate now", so that handler became the only thing that could end the
  process — and it exited only if `docker compose down` succeeded. The teardown is now bounded
  (`ApplicationScript.dbShutdownTimeoutMs`, 20s), the exit runs even when it fails or times out, and a
  second Ctrl+C abandons it instead of queueing behind the first.

- ccf2ae2: perf(dev): a save starts building 50ms sooner

  The dev file watcher collected changes for 80ms before handing a batch over, the largest fixed wait in a save once the
  build is fast. It now waits 30ms. Measured on minimal, a CSR component save went from 340ms to 278ms, and a second write
  30ms after the first (a format-on-save) still produced one update, because the build reads the file's latest content.
  `AKAN_DEV_WATCH_DEBOUNCE_MS=80` restores the old window.

- 2d8de1c: fix(devkit): executor, doctor, barrel and code-agent fixes from the devkit/cli bug sweep
  - **Workspace apps, libs and packages are listed in name order**, not in the order the file system answered. It
    shows in pickers, `akan context` / `akan doctor` listings, the `## Workspace` lines `akan agent install` writes,
    and the order a lib's `docker.preRuns` / `postRuns` land in a generated Dockerfile, which is now the same on every
    build.
  - **Barrel import rewriting no longer drops re-exports when two barrels are analyzed at once.** Concurrent analyses
    shared one regex position, so a build could leave an import on the whole barrel, differently from build to build.
  - **`akan doctor`, `akan workflow validate` and MCP `doctor_workspace` ignore a malformed workflow artifact** instead
    of throwing a `TypeError`.
  - **`SysExecutor`'s module listings filter on each module's own file** — they returned every folder — and find a
    service module at `lib/_<name>/<name>.service.ts`. `getScalarDictionaryFiles` reads `lib/__scalar/`, and
    `getTsConfig({ refresh: true })` re-reads the config it extends.
  - `akan code`: a prompt typed instead of answering drops the questions and approvals it replaced, a session past
    512 KiB still shows in `/sessions`, and an MCP token refreshed without `expires_in` is kept until the server
    refuses it instead of being refreshed on every connect.

- 2d8de1c: fix(devkit): stop re-exporting `lowerlize` from `@akanjs/devkit/workflow`

  The re-export was CLI plumbing that leaked through the facet's `export *`: it existed so one CLI script could
  import it, and that script has imported it from `akanjs/common` for a while. Nothing else used it. The function
  itself is unchanged — import `lowerlize` from `akanjs/common`, which is where it always lived.

- ccf2ae2: fix(dev): a page that quotes `export default function` in a code snippet builds for the CSR dev page

  The Fast Refresh rewrite of `export default function Name(` also rewrote the same text inside a template literal or a
  block comment, and appended a second `export default` for it. The CSR bundle refused the result with `Multiple
exports with the same name "default"`, so `?csr=true` failed on any page quoting such a component — eight docs pages
  in the akan app — while SSR rendered them. Only a declaration the parser reports as an export is rewritten now.

- 69f7178: fix: the first field run's findings — request context, module identity, and an honest agent surface

  Six fixes from running the in-page agent on a real product app, plus the one its own docs app hit.

  **Server components see the request again.** The RSC worker wrapped a render in `requestStorage.run(...)` only,
  and the flight stream pumps components after that scope has exited — every `getSelf()` read no cookies and
  bounced authed pages to `/signin`. The worker now keeps a request fallback pushed until the render settles, the
  same discipline `ssrFromRscRenderer` already used. The stack is global and last-push-wins across concurrent
  renders; pumping the flight render inside the ALS scope itself is the follow-up that removes the caveat.

  **`akanjs/fetch` is a vendor shared module.** It was bundled separately into the app and the vendored
  `akanjs/store` chunk, so `FetchClient`'s static serialized-signal registry split in two and the agent catalogue
  silently read the empty copy — every endpoint-named action refused as undescribed. The registry also moved to a
  `globalThis` symbol (the anchoring the shared client proxy already had), so a future duplicated module instance
  degrades to nothing instead of an empty surface.

  **The relay's return scalar registers on the client graph.** `agentTurn` lived in `akanjs/signal`, which no
  client bundle loads, so the chat's first probe of `fetch.runAgentTurn` threw `No scalar constant model for
agentTurn`. The scalar now lives in `akanjs/fetch` and `FetchClient` itself force-registers it — Bun links a
  barrel's `export *` modules lazily per used binding and its transpiler drops unused imports, so only a real call
  survives to do that.

  **`labelOf` reads the `text: "title"` role as the `Set` it is.** It asserted `readonly string[]` and called
  `.find`, so every screen-context label on a search-indexed model threw.

  **`akan build` relaunches itself once with the app env in place.** Bun macros snapshot `process.env` at process
  start, so the env the build resolves and publishes later is invisible to them — and any hand-written
  `@libs/<lib>/server` import (the sanctioned cross-lib entrypoint) puts that lib's env files, which read
  `getEnv()` at module scope, into the `getSerializedSignal` macro graph. `AKAN_PUBLIC_APP_NAME` is the one
  required key a workspace root `.env` cannot carry, so the CLI build now spawns itself again with it set and the
  child does the real build — the `AKAN_PUBLIC_APP_NAME=<app> akan build <app>` workaround is built in. The
  relaunch decision compares the env the process was **born** with, never the live `process.env`: the command
  dispatcher writes the resolved app name into `process.env` before any command method runs, which satisfies
  runtime readers but not macros — a guard reading the live value never fires (that inert shape is what alpha.19
  shipped). A `Relaunching with AKAN_PUBLIC_APP_NAME=…` line in the build output is the observable proof. The
  generated `sig`/`dict`/`srv`/`db` barrels also stopped walking parent _server_ barrels (they import the lib's
  own `@libs/<lib>/lib/<facet>` modules after `akan sync`), and `FetchClient.from` resolves its origin tolerantly,
  so a lib whose graph stays clean serializes with no env at all.

  **The agent surface stops publishing two lies.** Form setters for the base document fields (`setIdOnX`,
  `setCreatedAtOnX`, `setUpdatedAtOnX`, `setRemovedAtOnX`) are no longer tools — the server stamps those. And an
  action named after an endpoint is published with the endpoint's schema only when it declares at least as many
  parameters: one declaring fewer would silently drop the borrowed tail and read stale form state, which shipped a
  resident SMS with the wrong unit number in the field run. Such an action is refused by name and warned once in
  the console; trailing extras beyond the endpoint's arguments stay legal, which is the generated
  `create<Model>(data, options?)` shape.

- 5f53462: The guideline set drops what only the removed code generator read

  Six guidelines existed for `AiSession`'s codegen contract and nothing else, and are gone:
  `docPageRule`, `docSyncRule`, `moduleCodegen`, `enumConstant`, `sharedUiUsage` and `utilUiUsage`. Nothing in the
  workspace or in any skill named them, and their bodies asked the model for a `// File: <path>` block contract that
  an agent with edit tools cannot use. `akan-module` no longer offers `moduleCodegen` as a deeper read.

  Every `<name>.generate.json` is deleted, along with `Prompter.getGuideJson` and the `GuideGenerateJson` /
  `GuideScan` / `GuideUpdate` types `@akanjs/devkit` re-exported. The `codegenPriority`, `scans` and `update.rules`
  fields they carried were read by nothing after the generator left; the only consumer was `akan guideline show
--format json` echoing them back.

  `akan guideline` therefore loses its `--format` option — `list` prints names and `show` prints one instruction,
  which is what both did in their default mode anyway. Guideline names drop from 35 to 29. What remains is the
  deep-dive set the `AGENTS.md` table points at, plus the three documents `akan agent install` composes the
  workspace guide from (`conventions`, `workspaceOnboarding`, `framework`). MCP `get_guideline`, the
  `akan://guidelines/<name>` resources and the `akan guideline list` / `show` commands are unchanged otherwise.

- 69f7178: feat(config): a lib's `externalLibs` reaches every app in the workspace

  `libs/<lib>/akan.config.ts` has always accepted `externalLibs` — it typechecks, `AkanLibConfig` resolves it, and the
  lib scan result carries it — but nothing ever read the value back. All three consumers (the backend and rsc-worker
  bundle externals, the SSR pages bundle, and the production `package.json` dependencies) read the _app_ config, so a
  lib wrapping a runtime-sensitive dependency had to ask every app to repeat the declaration. Forgetting one surfaced
  as a native package bundled into the app rather than as an error.

  An app's `externalLibs` is now its own declaration plus every lib's, deduped with the app's entries first. A
  workspace where no lib declares one resolves exactly as before.

  The libs are read workspace-wide rather than narrowed to the app's own dependencies. That set comes from the
  dependency scan, and the incremental page rebundle re-reads this config on every file change from a child process
  that never scans — so narrowing it would put a full dependency scan in the hot path. The trade is that a lib's
  declaration also lands in the production dependencies of an app that does not use that lib.

  `LibExecutor.getConfig({ refresh: true })` now busts the module import cache the way the app config already did, so
  a `libs/<lib>/akan.config.ts` edited while the dev server runs is re-read instead of returning the first-loaded
  module.

- 69f7178: fix(sync): hold libraries to the root layout allowlist, and check a library's own `page/` tree

  `apps/<app>/base` was refused by `akan sync`, `akan doctor` and `akan quality scan`; `libs/<lib>/base` passed all
  three. The rule lives in one file — `workspaceLayout.ts` exists precisely so the three tiers cannot disagree — but
  the call sites read it behind `exec.type === "app"` / `for (const app of context.apps)` / `segments[0] === "apps"`,
  so a library root was never compared to anything at all. A lib could carry a `base/`, a `helper.ts`, a stray
  `script/`, and every command stayed green.

  Libraries now answer to their own allowlist, and it is the app's minus what only an app can use: no `main.ts`, no
  `capacitor.config.ts`, no `.akan` / `android` / `ios` / `mobile` / `script` / `secrets`, because a library is never
  booted or packaged. `index.ts`, `README.md` and `tsconfig.spec.json` are added, since a library ships as a package.
  `public/` and `private/` stay, because `syncAssets` symlinks them into each consuming app.

  Three more places the same gate was one-sided:
  - `akan doctor` walked `context.apps` only. It now walks libraries too and reports `lib-root-unknown-entry` beside
    the existing `app-root-unknown-entry`.
  - `akan quality scan` warned on an unexpected app root _file_ and nothing else — not a library root file, and not a
    root _folder_ on either side, which is the shape `base/` actually takes. It now reports all four
    (`akan.layout.{app,lib}-root-{file,folder}`). Its `lib/` facet rule kept its own copy of the allowlist and flagged
    a `<model>.signal.test.ts` that `akan sync` explicitly permits; both now read the shared helper, and the rule is
    renamed `akan.layout.lib-facet-file` so its name no longer collides with the library root it was never about.
  - A library's `page/` folder was validated only once an app opted into it with `syncPageLibs`. An app checks route
    filenames in `getPageKeys`, which a library has no equivalent of, so `libs/<lib>/page/Component.tsx` synced clean
    in the library it belongs to and failed in somebody else's app. `akan sync <lib>` now reports it as a scan
    violation, from the same rule `validatePageSourceFile` throws — split out as `getPageSourceFileViolation` so the
    reason is available where throwing is the wrong answer.

- 69f7178: fix(lint): scope the module plugins to apps/libs, downgrade `noUnnecessaryConditions`, and stop truncating at 20

  Four reports from one workspace migration (5 apps, 11 libs, ~2,950 linted files), all in what the shared config
  and `akan lint` do rather than in what a rule finds.

  **`noUnnecessaryConditions` ships as `warn`.** Biome 2.5.8's inference, with `domains.types: "all"` on, is wrong
  on three shapes this framework uses everywhere — reproduced here, not taken on report: `useRef(false).current`
  narrowed to its initial literal, `useRef<HTMLTextAreaElement>(null).current` treated as non-null, a `#private`
  boolean flag narrowed the same way, and `RegExp.prototype.exec()` treated as non-nullable. Of 86 findings in the
  reporting workspace 65 were of those shapes, where deleting the guard is a null dereference. The 21 real findings
  are worth keeping, so the rule stays on as a warning rather than being dropped.

  **The akan-module plugins apply to `apps/**`and`libs/**` only.** `no-import-external-library` was scoped to a
  bare `**/index.ts`, so it fired on any package entry in the workspace — a Hardhat package whose public surface
  genuinely _is_ third-party types had no way out but a nested `biome.json` for the whole subtree, which replaces
  the parent's config rather than merging. Same scoping for `no-deep-internal-import`,
  `no-redeclare-predefined-endpoint`, `no-return-in-store-action`, `no-js-private-class-method`, and the
  server-component plugins. `no-bang-comment-in-client` stays broad on purpose: it is about browser-reachable code,
  not about akan module conventions, and a `//!` shipping to every visitor is no better in a plain package.

  **`**/lib/\_\_lib/**` joins the generated-file override.** It is scaffolded, gitignored, regenerated by `akan sync`,
  and unused-import-clean by construction — so `biome check --write` stripped the imports and the next sync put
  them back, 116 diagnostics per lap.

  **`akan lint` prints up to 200 diagnostics** and takes `--max-diagnostics <n>` (`0` for no limit). Biome's default
  is 20; a run that shows 20 of 44 reads as "20 problems left", so a change in the _mix_ of findings looks like
  progress.

  **`akan lint` pins the config path.** `biome.json` is strict JSON, and a JSONC comment in it makes Biome 2.5.8
  fall back to config discovery instead of reporting the parse error — it then aborts on whatever nested root
  config the walk finds, typically inside a directory `files.includes` excludes, naming a file the author never
  touched. With `--config-path` the parse error lands on the offending line. `Linter` and the workspace runner also
  accept `biome.jsonc`, which is where a comment is legal, and the workspace template now excludes `.claude` so an
  agent worktree's stale config is not in the walk to begin with.

  Grit plugin diagnostics _are_ suppressible, contrary to the report: the category is `lint/plugin`, so
  `// biome-ignore lint/plugin: <reason>` and `// biome-ignore-all lint/plugin: <reason>` both work. The bare
  `// biome-ignore plugin:` form Biome's own diagnostic label suggests does not. Written down in the agent guide.

- 5f53462: A server-side loopback fetch follows the port the process was actually run with, so a container started with
  `PORT=80` renders instead of failing every page with `base.error.serverUnreachable`.
  - `getEnv().serverPort` fell back to a literal `8282` on the server side, and only `akan start` ever set
    `AKAN_PUBLIC_SERVER_PORT`. A production image overriding the Dockerfile's `ENV PORT=8282` therefore bound one
    port and pointed the RSC worker's `fetch.*` at another; the SSR render failed on every route, with no other
    symptom than the transport error. When the origin resolves to `localhost` — the self-call — the port now comes
    from `PORT`. A `SERVER_HOST` naming another host is not a self-call and keeps the explicit port, and
    `AKAN_PUBLIC_SERVER_PORT` still outranks both.
  - `AkanApp` publishes the port it resolved as `PORT` to the replica it runs in-process and to every child it
    spawns, so `new AkanApp({ port })` reaches the tree the same way the env var does. In solo mode that is also
    what makes the option bind: `AkanServer` reads `PORT`, so an explicitly configured port was previously ignored.
  - `akan build` no longer publishes `AKAN_PUBLIC_CLIENT_PORT` / `AKAN_PUBLIC_SERVER_PORT` into the build process's
    own env. Bundling `define`s every `AKAN_PUBLIC_*` into a literal, so with `PORT_OFFSET` set the builder's dev
    port was baked into the artifact, where no deployment env could override it.

- 2d8de1c: fix(code): an MCP server that refuses a stored token gets one refresh before `akan code` asks for a sign-in

  `akan code` refreshed an MCP server's token only when the stored expiry said it had run out. A server that refused
  the token earlier — it was revoked, or it was a refreshed token the server issued with no lifetime, which is kept
  until refused — sent the session straight to `sign-in needed · /mcp login <name>`, even though the stored refresh
  token would still have worked.

  On a 401 at connect, a server holding a refresh token now gets exactly one refresh (or the token another session
  already stored since), and the connect is retried with it. Only when that refresh is refused, or the new token is
  refused too, is the server listed as needing a sign-in. A 401 is never retried a second time, so a server that
  refuses every token costs one refresh, not a loop.

- 2d8de1c: fix(code): an MCP tool call refused mid-session refreshes the token once and retries

  `akan code` refreshed an MCP server's token only while connecting. A token that expired or was revoked during a
  long session made every call to that server fail with `MCP server "<name>" requires authentication`, which named no
  way out, until the session was reloaded.

  A call answered 401 now gets one refresh (or the token another session stored since), reopens the server with it —
  on a new streamable HTTP session, since a server may bind its session to the token that opened it — and is retried
  once. If the refresh is refused, or the new token is refused too, the call fails with `MCP server "<name>" needs
signing in — /mcp login <name>`, and later calls to that server answer the same without refreshing again.

  Calls refused together share one refresh, and so does every connection in the process that would present the same
  refresh token — a sub-agent's, or one opening with an expired token — because a server that rotates refresh tokens
  may revoke the whole grant when one is presented twice. The token file's format and location are unchanged.

- 2d8de1c: fix(code): two `akan code` sessions refreshing the same MCP token make one refresh between them

  Every `akan code` process refreshes an MCP server's token itself, from the one token file they all share. Two
  sessions whose calls were refused at the same moment each presented the same refresh token, and a server that
  rotates refresh tokens refuses the second use — signing that session out, or revoking the whole grant.

  A refresh now runs under a lock file beside the token file (`mcpAuth.json.lock`, the same kind of lock `akan login`
  takes on `~/.akan/config.json`). The token is read again once the lock is held: if another session already replaced
  it, that token is used and no refresh is made. A lock left by a process that died is taken over; one a live process
  holds for more than 30 seconds reads as a failed refresh. The token file's format and location are unchanged.

- 2d8de1c: fix(code): `/mcp remove` says when the home file still declares the server, and honours `--local`

  `akan code` reads MCP servers from two files — `~/.akan/code/mcp.json`, which every repo reads, and the repo's
  `.akan/code/mcp.json`, which wins a name both declare. `/mcp remove <name>` takes the repo's entry first, so on a
  name both files declare the home file's declaration took over after the reload, possibly with a different command
  or url, while the notice read only "removed X from the workspace file". The notice now adds that the global file
  still declares it, so it still applies, and that running `/mcp remove X` again removes that one too.

  `--local` was accepted by `/mcp remove` and ignored. It now means what it means for `/mcp add`: this repo's file
  only. A name only the home file declares is left alone, and the reply says where it is declared.

  `McpServerConfig.remove(workspaceRoot, name, only?)` takes the scope as an optional third argument; without it the
  lookup order is unchanged. The `akan-code` skill's manual now names both files and both flags.

- 2d8de1c: fix(code): `/mcp` says `sign-in needed` for a server whose token stopped working mid-session

  An MCP server whose token could not be renewed during a session answered every tool call with `needs signing in —
/mcp login <name>`, but `/mcp` kept listing it as `signed in` — the state from when the session connected. Its row
  now turns to the same `sign-in needed · /mcp login <name>` a failed connect shows, and `/mcp <name>` says it needs
  signing in instead of listing tools that cannot answer; a server that failed to connect for want of a sign-in no
  longer claims it "connected and published no tools" there either. `/mcp login <name>` (or `/mcp reload` once a
  usable token is stored) reopens the session, and the server reads as signed in again.

- ccf2ae2: fix: a native target's dev build has its own output folder

  `akan start-ios`, `start-android` and `start-desktop` without `--release` built into the same
  `.akan/native/<target>/build/<platform>` as `build-ios`, `build-android`, `build-desktop` and `--release`, so a dev
  session deleted the release build there, a desktop installer included, and put a dev build under its name. Dev builds
  now go to `.akan/native/<target>/dev/<platform>`; the first dev session after the update builds from scratch once.

- ccf2ae2: `akan start-desktop`, `start-ios` and `start-android` print a page's log once, at the level it was logged, and say a
  boot came up in one line
  - A boot that comes up prints `cmdc ios ready · iPhone 16 · http://localhost:8283 · 12.4s` and nothing else; its steps
    (prepare, build, install, launch) are debug. A boot that fails prints every step it took ahead of the error. A native
    config warning still prints as it happens.
  - A page line reads `WARN  [page:WsClient] WebSocket message process failed …`: stamped once by the CLI's logger, at
    the page's own level, with no `[default]` label, no empty line after it, and a multi-line message kept together. A
    page logger writes `[Name] message` at the console method of its level inside a native shell, and the desktop host
    and iOS tag each line `[page<+><#window> <level>]` for the CLI to read back.
  - Android forwards the page console through the bridge in a dev build too, so logcat carries each line at its level
    and a `console.error("%s", …)` substitution the way the devtools show it; iOS writes os_log at the page's level. An
    uncaught error forwards its message along with WebKit's frames, which carry none.
  - Frame tracing (`[akan:frame:…]`) is opt-in (`?akanFrameDebug=1` or `localStorage["akan:debug:frame"] = "1"`) and
    logs at debug, once per event; a mobile or desktop target no longer turns it on for every visibility change.
  - Lines no page or host wrote (the simulator, WebKit) and where the host's pages come from are debug; `--verbose` shows
    the former. `start-desktop` and friends ask a dev server whose builder idled out for its health, not its home page,
    so they no longer report it missing while it wakes.

- c45ac6c: fix(lint): stop `//!` markers from shipping to the browser

  Bun's bundler classifies `//!` and `/*!` as legal comments — the `@license` / `@preserve` class it must preserve
  for licence compliance — and keeps them through `minify: true`. Everything else goes: `//`, `/* */`, `//*`, `//?`,
  and `// TODO:` are all stripped. But the workspace `AGENTS.md` prescribes `//!` as in-code marker 4, "disabled or
  must-fix code", so the convention itself guaranteed that internal notes about broken and unfinished code shipped
  verbatim to every visitor. A deployed app served eight of them in one chunk, including `//!env로 옮겨야함`,
  `//!need to change`, and `//! Need to fix after bunjs migration`.

  There is no bundler-side fix: `legalComments` is not a `Bun.build` option, and `Bun.Transpiler.transformSync`
  preserves `//!` too. The source is the only place to stop it.

  `no-bang-comment-in-client.grit` now bans the marker in browser-reachable code — `ui/`, `webkit/`, `common/`,
  `page/**/*.tsx`, `*.constant.ts`, `*.store.ts`, and the five module component suffixes — while leaving it legal in
  server, `srvkit/`, and CLI files, which never reach a bundle. The five existing occurrences in `akanjs` and the
  libs became `// FIXME:`.

  The rule anchors the marker to line start or to whitespace after code, so a literal like `"https://host//!path"`
  does not trip it. Comments are trivia rather than nodes, so the diagnostic spans the module and a marker on a
  file's very first line is invisible to the pattern — the one case the rule cannot see.

  Rebuilding `apps/akan` takes the bundle from two `//!` comments to zero, with the third-party `/*!` licence
  blocks left intact.

- f882bbc: feat(lint): `no-init-fetch-in-client` — keep slice hydration on the server

  `fetch.init<Model><Suffix>` is not a request, it is a hydration snapshot: `#registerSlice` composes it out of the
  slice's list and insight queries and returns a `ServerInit` whose only consumer is the `init` prop of
  `Load.Units` / `Load.View`, which seeds the store from it before React renders. `fetch.get<Model>Init<Suffix>` is
  the same call returning the payload alone. From a route both resolve before the first byte and the markup ships
  populated; from a client component they are two extra round-trips for a shell the browser already painted empty,
  landing in a local variable nothing reads — `Load.*` seeds state, so a value held in a client closure reaches
  nowhere. Nothing in the framework flagged this, and the mistake reads as an ordinary load.

  The fix the message points at is the route: `await fetch.initXInY(...)` in `page/**` and pass the result down as
  an `init` prop, or hand the unawaited promise to a `Zone`. The client is not missing the load either — every
  slice also generates `st.do.init<Model><Suffix>()`, which runs the same two queries and commits them to state.

  The gate is the file, not the call site. `"use client"` is anchored to `JsDirective`, so the same text as an
  ordinary string literal or inside a template-literal code sample — both common in docs pages — is not mistaken
  for the directive. `*.store.ts` is added by name, being client-only by role while carrying no directive.

  The name is matched by shape, a lint rule having no way to know which slices exist. The generated one is `init`
  - `Capitalize<refName>` + `Capitalize<suffix>`, so it always carries two capital-led segments; requiring the
    second is what keeps a hand-written `initPayment` / `initSession` endpoint out, and `initializeSomething` was
    never at risk since `init` is followed by a lowercase letter there. A custom endpoint spelling the generated
    shape exactly — `initPaymentSession`, `get<X>Init<Y>` — is the residue, suppressible with
    `// biome-ignore lint/plugin: <reason>`.

  `view` / `edit` hydrate the same way but are deliberately unmatched: `edit<X>` is a plausible custom endpoint
  name.

  A runtime guard was considered instead and rejected: CSR and Capacitor builds render route modules in the
  browser (`RootRenderLayer` in `pkgs/akanjs/webkit/bootCsr.tsx` awaits the page's own async render), so
  `typeof window !== "undefined"` holds for a perfectly correct page there and nothing at runtime can tell that
  apart from a client component calling the same thing after hydration.

- 69f7178: feat(lint): ban `cnst` model types in `*.Util.tsx` / `*.Zone.tsx` props

  `Util` and `Zone` are always client components, so a `cnst.Banner` / `cnst.LightBanner` prop is a hydrated class
  instance the server has to hand across the boundary — the functions are stripped on the way and what arrives is a
  plain object wearing the model's type. `no-model-type-in-util-zone.grit` reports it and points at the two shapes
  that work: take `bannerId: string` and read the model from the store, or take the payload the framework already
  serializes.

  Three exemptions, because none of them is an instance. `cnst.<Enum>["value"]` is an indexed access that resolves to
  a string union, which is how every enum prop in the codebase is already written (`roles: cnst.AdminRole["value"][]`).
  A `ClientInit` / `ClientView` / `ClientEdit` type argument is mapped through `GetStateObject<…>` before it reaches
  a prop, which is the sanctioned server-to-client handoff. A `ModelsProps<cnst.Setting>` type argument spends the
  model on `onClickItem?: (model: M) => unknown` and nowhere else, so it is the function-typed-prop exemption reached
  through a generic — whoever passes the callback is a client component already holding the value.
  `ModelProps<"setting", cnst.LightSetting>` stays reported: it spreads the model onto the props themselves, and the
  `Unit` / `View` files that take it are server components outside this rule's scope. Any _other_ indexed access is
  still reported — `cnst.Banner["image"]` is a `File`.

  The rule keys on the `cnst.` qualifier in a type position, so it never touches a value expression, and it is scoped
  to those two filename suffixes: `Unit` and `View` are server components and keep taking the model itself.

  Only prop positions are read: a `*Props` interface or type alias, and the inline object type on the component's own
  parameter. A `cnst` type that never leaves the file is not a boundary crossing and is left alone — a local
  annotation, a callback parameter the framework itself types with the model (`renderItem`, `renderList`), a
  module-scope helper, a non-`Props` local shape, and the props of a component nested inside another one. A
  function-typed prop (`onPick?: (t: cnst.LightTicket) => void`) is exempt too: a closure cannot cross the RSC
  boundary at all, so whoever passes it is a client component that already holds the value.

- 5f53462: fix(lint): `non-scalar-props-restricted` covers `*.Unit.tsx` and `*.View.tsx`

  The guide has always said a server component may not hand a function prop across the client boundary in a page, a
  Unit or a View, but the rule was scoped to `page/**` only. Units and Views are always server components, so a
  function prop there fails at the boundary at runtime; lint now says so first.

- ccf2ae2: `akan start` replaces its backend one restart at a time, so saves in quick succession can no longer leave a second
  gateway holding the port.
  - A save whose restart came due while the previous one still waited for the old backend to exit used to signal the
    same process again and then spawn a second backend beside the first. The host kept the one that lost the port,
    restarted it on every save, and the untracked one went on answering. A restart that comes due now runs after the
    one in flight, and a config or metadata recycle and `akan start`'s shutdown wait for it too.
  - A gateway that cannot bind its port no longer reports itself ready while it waits for its replicas to exit.

- 2d8de1c: fix(release): the published packages no longer carry test-run files from `local/`

  `akanjs` 3.0.0-beta.19 shipped 65 files (SQLite databases and logs, 820 KB) and `@akanjs/devkit` 2 from the
  gitignored `local/` directory the test suites write into, because both builds copied the package directory whole.
  `build-package` and `akanjs`'s own build now leave `local/` out, and `verify-akan-publish-packages` refuses a package
  whose pack list still contains it.

- c45ac6c: perf(build): precompress the CSS bundle, and serve brotli sidecars ahead of gzip

  The compiled stylesheet went out uncompressed in production. `precompressArtifacts` only walked
  `.akan/artifact/client`, so every JS chunk got a `.gz` sidecar while the CSS — written to
  `.akan/artifact/styles` — got none, and `#fileResponse` fell through to streaming the raw file. Nothing was
  wrong on the serving side: `#isCompressible` already accepts `text/css` and the sidecar lookup already ran.
  The file simply was not there. On one deployed app that was 319KB on the wire per cold load, against 45KB
  gzipped. The CSS is and always was minified — Lightning CSS runs in `prepareCssAsset` — so this is purely the
  transfer encoding.

  Sidecars are now written for `styles/` too, and a `.br` sidecar is written alongside every `.gz`.

  Brotli is tried first and gzip remains the fallback, because browsers only advertise `br` on secure origins.
  Quality is 11 for CSS and 9 for everything else: there is one CSS asset per basePath and it is the largest
  single file an app ships, worth ~20% over gzip for ~0.2s, while spending 11 on several hundred JS chunks costs
  ~12s of build time for a few hundred KB. Measured on `apps/akan`: 371 files, 14.5MB raw, 4.2MB gzip, 3.9MB
  brotli, and the CSS bundle 103KB raw → 16.2KB gzip → 13.0KB brotli. The compress phase went from ~0.3s to
  ~0.64s. Gzip sidecars moved to level 9, which is free at build time and was previously left at the default.

  Encoding negotiation moved out of `WebRouter` and `AkanApp` into `resolveEncodedSidecar`. Both classes carried
  their own copy of the gzip lookup plus `#acceptsGzip` / `#isCompressible`, and a gateway that disagrees with
  its child about which encoding a request accepts serves a body the caller cannot decode. The shared version
  also honours `q=0` as the refusal it is, and no longer treats a token merely starting with `br` as brotli.

  **Anything caching in front of the app must pass `Vary: Accept-Encoding` through.** The header was already
  set, but it only mattered when one encoding was on offer; with two, a proxy that drops or ignores it will
  hand a brotli body to a client that asked for gzip. Artifacts now carry both sidecars, so a build's static
  output grows by roughly the brotli total (3.9MB for `apps/akan`).

- 5f53462: feat(route): a route's head is JSX only, and analytics is the app's own component

  **`.metadata()` is gone, along with the `metadata` / `generateMetadata` exports and the `AkanMetadata` type.** A route
  had two ways to say the same thing — an object of `title` / `description` / `openGraph` / `twitter` / `alternates`
  that the server translated into tags, and `.head()` taking the tags themselves — and could use only one of them per
  module. Every app in the workspace already wrote `.head(<>…</>)`. Rewrite an object as the tags it produced:

  ```tsx
  .head(({ projectId }) => (
    <>
      <title>{`Project ${projectId}`}</title>
      <meta name="description" content="Project workspace" />
      <meta property="og:image" content="/og/project.png" />
      <link rel="canonical" href="https://example.com/project" />
    </>
  ))
  ```

  A legacy route that still exports `metadata` or `generateMetadata` now fails the load as an unsupported export,
  the same way any other stray export does. The hreflang alternates Akan adds per locale are unchanged; the only thing
  that could suppress them was an `alternates.languages` object, so leave them out of the JSX.

  **`.gaTrackingId()` and the `gaTrackingId` export / `System.Provider` prop are gone.** Which tags load, in which
  environment and behind which consent banner are the app's decisions, and the framework's built-in `Gtag` made none
  of them. Render a `"use client"` component that loads gtag.js from the root layout's `.render()` instead — the
  routing guide has one. GA4's Enhanced measurement already counts the router's `history.pushState` navigations, so
  the component only loads the tag.

  The head-snapshot path used by the experimental partial commit (`AKAN_PUBLIC_RSC_PARTIAL_COMMIT=1` with
  `rscPatchHeadSafe`) was fed only by the metadata object, so it now always falls back to a full navigation.

- 5f53462: fix(build): the production server bundle keeps its identifiers, so a class still names its own log lines

  `akan build` compiled `main.ts`, `server.ts`, the RSC worker and the console runtime with `minify: true`, which
  includes `identifiers`. Renaming every class in a server bundle is renaming the only identity several parts of
  the framework read back at runtime:
  - `serve()` gives each service `new Logger(this.constructor.name)`, so a production log line read
    `[P6e] ... Updating 0 Floors' Awairs Latest Air Data` — the class the message came from is exactly what a log
    filter (`akan logs --child`, `--grep`) needs and the one thing the record no longer carried.
  - `Exception` and `Err` set `this.name = this.constructor.name`, so a 500's logged error name was mangled too.
  - A guard's `static name = "User";` is what `fetch` serializes, what the API explorer filters on, and what
    `mcpExposure` compares against `"Public"`. The convention held the framework's own guards together; a guard
    that omitted it silently published a two-letter name.
  - Every frame of every stack trace lost its function and class name, on a single-line bundle that has no
    source map to fall back on.

  Server bytes are read from the image, never sent to a client, and the measurements say identifier mangling was
  not buying much: on `minimal`, `server.js` grows 5.5MB → 7.4MB, boot moves 202ms → 206ms (median of five), and
  peak RSS stays inside the noise band. `minify.whitespace` and `minify.syntax` are unchanged, and the browser
  bundles — CSR, page and client entries — still mangle identifiers, where the bytes actually travel.

  `minify.keepNames` would have been the narrow fix; Bun 1.4.2 accepts the flag in `BuildConfig` and renames
  classes anyway, which `applicationBuildRunner.test.ts` now pins so the flag can be adopted when it lands.

- 69f7178: fix(build): target the server when bundling `client-ssr`, so SSR keeps happening

  `ClientEntriesBundler` hardcoded `target: "browser"`, and both bundles go through it: the browser one under
  `client` and the **server-executed** one under `client-ssr`, which `SsrFromRscRenderer` loads with
  `await import(chunkId)`. The browser target resolves the `browser` export condition, so a dependency whose
  `browser` entry touches a DOM global at module scope threw the moment the SSR renderer imported the chunk.

  That throw lands while React is rendering the shell, so the failure is not scoped to the offending subtree — the
  whole document degrades to client rendering, with one browser console line (`Switched to client rendering because
the server rendering errored: document is not defined`) and a ~1KB server body holding nothing but an empty
  Suspense placeholder. It was reported against `react-markdown` → `micromark` →
  `decode-named-character-reference`, whose browser entry is `const element = document.createElement('i')`, and it
  hit **every** route: the generated root layout imports the app store, so the shared UI graph is in every client
  entry's SSR chunk graph.

  `ClientEntriesBundler` now takes the target as an option — still `"browser"` for the browser bundle — and
  `resolveSsrClientBundleOptions` (was `resolveSsrClientExternalOptions`) carries `target: "bun"` for `start` and
  `build` alike, so neither `client-ssr` call site can drift. `conditions: ["node"]` is not a fix: Bun _adds_
  conditions to the target's defaults, so `browser` still wins. The target itself has to say server.

- ccf2ae2: feat(dev): SSR pages load their client code from a dev module registry
  - Under `akan start`, an SSR page's `"use client"` code now comes from a module registry under
    `.akan/artifact/ssr-dev`, the same machinery the dev CSR registry uses, instead of the route chunks. React and the
    akanjs vendor facets stay the import map's, so the page keeps one React and one store registry. The route chunks and
    the `client-refresh` that re-imported all of them are gone from dev; `akan build` is unchanged.
  - A save patches the changed module in place with React Fast Refresh: state stays, and on minimal a component edit
    shows in about 110ms instead of 900ms. Undoing an edit now shows too; with chunks the browser kept the module it had
    already imported for that URL. A client module the RSC payload names that also exports constants re-runs in place.
  - A save that changes nothing the server renders (a `"use client"` module that keeps its export names, or a module only
    client code imports) keeps the page's build id and refetches no RSC payload. One that does — a component both sides
    render, a constant — holds its client patch until that save's pages build lands, then sends the patch and the RSC
    refresh together, so the page never runs new client code against old server props. A constant edit that reloads
    waits for that build too, and a backend restarted by a server-only save renders from the latest pages build.
  - The registry builds once in a build worker after the dev server boots, beside the builder's slow lane, and each route
    build adds the entries its page names that the registry lacks; a page served before the registry exists waits for
    it in the browser, in short holds. Route builds no longer bundle browser chunks in dev, which took about 240MB off
    the builder's peak on apps/akan.
  - Most saves are patched in the resident builder: a new file, a new import from a package something already resolved,
    a moved or renamed file (a case-only rename, `Foo.tsx` to `Foo/index.tsx`, a file created beside a folder an import
    resolved to), a deleted module brought back. A whole build in a build worker is left for a new npm package, a signal
    save (its metadata is inlined into the client runtime; a dictionary save does not rebuild the SSR registry, which
    inlines none), and a registry whose last whole build was cut short. A save that does not compile — a typo in an
    import included — is reported by the builder at once, and the save that fixes it patches in about 120ms.
  - A failed build keeps the registry the tabs and the next save read. Its error stays on the overlay, is shown to a tab
    opened while it stands, and clears with the save that fixes it — for a route that failed on a shared module too,
    which is built again once a newer build goes green. A broken file no page imports any more stops failing saves.
  - A client module whose top level threw, or a store that throws at startup, recovers with the save that fixes it, and
    the dev server's error page carries the HMR client, so it reloads once the fix lands. A pages bundle that builds but
    throws while it loads shows its error while the RSC worker keeps serving the bundle it had.
  - A tab that reconnects after a backend restart loads the patches it missed and refetches its payload instead of
    reloading; one that reconnects to a new dev session (a new `akan start`, a config restart) reloads onto its registry.
    A tab that booted beside the vendor file of the build before loads the newer one, so a new npm import in a leaf
    component works without a manual refresh.
  - A build worker exits with the builder that spawned it, and a boot build whose worker was killed is retried after 10
    seconds. On Windows, registry writes retry a rename refused while a reader holds the file, and a build worker hashes
    the same bundle config as the builder, so saves are not all handed to whole builds.

- 2d8de1c: fix(code): at most `maxConcurrent` sub-agents run at once across the whole tree

  `/agents` says a profile runs sub-agents "at most N at once", but each `task` pool counted only its own children,
  so a child agent could open N of its own while its parent's N were still running — with the shipped presets (two
  levels, three at once) up to 12 sub-agents ran at once instead of 3.

  The running count now travels with the tree's token tally (`SubagentSpend` gained `running`), so every pool of one
  tree checks the same number. A `task` over the limit is refused, as before, and never queued: every ancestor keeps
  its slot while it waits on its child, so a queued child would deadlock the tree. The refusal tells an agent that has
  sub-agents of its own running to wait for one of them or do the work itself, and one that has none to do it itself.

- 2d8de1c: fix(code): a sub-agent that fails or is stopped still spends from the tree's budget

  A sub-agent's tokens were added to the tree's tally only when its run returned normally. One whose run threw — a
  provider or engine error after it had already spent tokens — added nothing and said nothing, so a tree of failing
  sub-agents could spend past the budget without `task` ever refusing; one stopped by its parent's interrupt was
  counted but announced as "finished".

  Each sub-agent's own tokens are now added exactly once however it ends, and the notice says how it ended:
  `explore sub-agent finished|failed|stopped, N tokens (M of B spent)`. A sub-agent's own children are still counted
  by its pool, so nothing is counted twice.

- 2d8de1c: fix(code): an interrupt that lands before a sub-agent's run is live stops it

  A sub-agent listened for its parent's interrupt only once it had been created, and the engine ignores an abort that
  arrives before a run is live. So an interrupt pressed while a `task` was still opening its sub-agent — connecting
  its MCP servers, say — or in the moment between that and the sub-agent's run starting was lost: the sub-agent ran
  its whole task anyway, and in the second case its notice even said "stopped".

  A sub-agent whose parent was interrupted while it was being created now never starts, and one interrupted after that
  is stopped as soon as its run is live. Either way it reports `stopped`, and its tokens are added to the tree's tally
  once.

- 2d8de1c: fix(code): every sub-agent of one tree draws on one token budget

  A profile's `subagent.budget` is documented, and shown by `/agents`, as the tokens "a whole subagent tree may
  spend", but each `task` pool kept its own count. A child's pool started from zero against the same ceiling and
  counted only its own children, so with the shipped presets (two levels, three at once) a tree could spend several
  times the budget before anything refused.

  The count is now one object for the whole tree: the root pool starts it, hands it to every child agent it opens
  (`CodeAgentOptions.subagentSpend`, forwarded through `AkanCodePlugins` to the child's pool), and each sub-agent's
  tokens are added to it when that sub-agent finishes. Once the tree has spent the budget, `task` refuses at every
  level, and the "sub-agent finished" notice reports the tree's total. Depth and concurrency limits are unchanged.

- 5f53462: The CLI's AI editor is removed, and with it the `--ai` commands

  `AiSession` — the langchain-backed editor that asked a model to write module constants, dictionaries, scalars,
  UI components, guideline instructions and abstract files — is deleted, along with every command that drove it.
  Gone: `akan set-llm`, `akan reset-llm`, `akan ask`, `akan compact`, `akan generate-instruction`, `akan
update-instruction`, `akan generate-document`, `akan reapply-instruction`, and the `--ai` flag on `akan
create-module` and `akan create-scalar`. The scaffolding halves of those two commands are unchanged and are now
  what they always do.

  `akan guideline list` and `akan guideline show` are unaffected — guidelines are bundled files the CLI reads and
  never writes, and MCP `get_guideline` serves the same ones. `akan quality scan` still warns on an abstract past
  300 lines; there is no longer a command that rewrites one for you.

  The `@langchain/*` dependencies leave `@akanjs/cli`, `@akanjs/devkit` and the workspace root — they were the
  heaviest lazy-loaded stack the CLI carried, and `EntryModuleGraph` no longer has to guard against one reaching
  an entry. The workspace-global config at `~/.akan/config.json` no longer holds an LLM key; an existing `llm`
  entry is ignored and can be deleted.

  This is the dev-time editor only. The in-page agent's runtime `LlmAdaptorRole`, `option.setLlm(...)` and the
  shipped adaptors are a different surface and are untouched.

  Step-by-step migration: `akan guideline show workspaceRecipes`, Recipe 8.

- 2d8de1c: fix(build): `export *` in a `"use client"` module is a build error, and a dev build failure says why

  The server replaces a `"use client"` module with one client reference per name the module exports, and the names
  come from Bun's export scan — which reports none through `export * from "./x"`. So a star re-export in a client
  module registered nothing: a star-only file was silently no client boundary at all, and a file mixing named exports
  with a star lost the star's names on the server, where they were `undefined` in a server component while the same
  import worked in a client one. `libs/shared`'s `User.Template.tsx` did exactly this with the leave-flow components.

  Like Next.js, the build now refuses it, in `akan build` and `akan start` alike, naming the file, the specifiers and
  the fix:

  ```
  libs/shared/lib/user/User.Template.tsx is a "use client" module, so it cannot `export * from "../../ui/UserLeave"`:
  the server sees only the names a client module declares, and a star re-export declares none. Re-export them by
  name — `export { … } from "../../ui/UserLeave"`.
  ```

  `export type * from` and `export * as ns from` stay allowed, and a module without the directive is untouched. A
  barrel that mixes client-only files with isomorphic ones should drop the directive instead: each client file keeps
  its own, and the barrel stays importable on the server.

  A failed bundle during `akan start` used to report only the bundler's own message, "Bundle failed". The dev build
  now prints the reasons nested under it, the way `akan build` already did.

- 2d8de1c: fix(windows): `akan` commands and the dev build worker no longer stop silently at a missing file

  On Windows, Bun lets a process exit while a `Bun.file` read of a file that does not exist is still pending, if
  nothing else is keeping it alive. `akan build` stopped right after `sync` without an error, and the dev server's boot
  build ended with "build worker exited with code 0 before reporting a result" on any app that had no font cache yet.
  The CLI and its build workers now await their work from the entry module, which keeps the process alive until it
  settles; a failed command still prints its error once and exits 1.

- ccf2ae2: fix(cloud): on Windows, a `~/.akan/config.json` write waits for another command's read instead of failing

  Windows refuses to rename over a file another process has open, and every `akan` command reads `config.json`
  outside its lock. On a Windows VM, a writer racing two readers had 1374 of 1579 renames fail with `EPERM`. A token
  refresh that lost that race fell back to the stored session. A session in its last hour is sent without
  `Authorization`, so one of two commands started together saw the cloud as signed out. And when the lost write was
  the one after the refresh, the rotated refresh token was never saved, so the next command had to sign in again.
  `GlobalConfig` now retries the rename on `EPERM`, `EACCES` and `EBUSY` for up to about five seconds on Windows.
  Under the same two readers, every write landed, the slowest after 40 tries (1.9s).

- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [69f7178]
- Updated dependencies [69f7178]
- Updated dependencies [69f7178]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [f882bbc]
- Updated dependencies [8c31d54]
- Updated dependencies [5f53462]
- Updated dependencies [69f7178]
- Updated dependencies [5f53462]
- Updated dependencies [f882bbc]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [f882bbc]
- Updated dependencies [f882bbc]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [69f7178]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [69f7178]
- Updated dependencies [f882bbc]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [69f7178]
- Updated dependencies [69f7178]
- Updated dependencies [5f53462]
- Updated dependencies [69f7178]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [f882bbc]
- Updated dependencies [69f7178]
- Updated dependencies [69f7178]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [c45ac6c]
- Updated dependencies [69f7178]
- Updated dependencies [69f7178]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [2d8de1c]
- Updated dependencies [5f53462]
- Updated dependencies [8c31d54]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [69f7178]
- Updated dependencies [69f7178]
- Updated dependencies [69f7178]
- Updated dependencies [f882bbc]
- Updated dependencies [2d8de1c]
- Updated dependencies [69f7178]
- Updated dependencies [5f53462]
- Updated dependencies [22aa04f]
- Updated dependencies [69f7178]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [2d8de1c]
- Updated dependencies [69f7178]
- Updated dependencies [2d8de1c]
- Updated dependencies [2d8de1c]
- Updated dependencies [2d8de1c]
- Updated dependencies [f882bbc]
- Updated dependencies [69f7178]
- Updated dependencies [f882bbc]
- Updated dependencies [f882bbc]
- Updated dependencies [5f53462]
- Updated dependencies [22aa04f]
- Updated dependencies [69f7178]
- Updated dependencies [2d8de1c]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [f882bbc]
- Updated dependencies [69f7178]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [3ebd8e1]
- Updated dependencies [326da07]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [c45ac6c]
- Updated dependencies [2d8de1c]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [22aa04f]
- Updated dependencies [f882bbc]
- Updated dependencies [2d8de1c]
- Updated dependencies [5f53462]
- Updated dependencies [c45ac6c]
- Updated dependencies [f882bbc]
- Updated dependencies [2d8de1c]
- Updated dependencies [ccf2ae2]
- Updated dependencies [2d8de1c]
- Updated dependencies [ccf2ae2]
- Updated dependencies [f882bbc]
- Updated dependencies [326da07]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [2d8de1c]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [2d8de1c]
- Updated dependencies [2d8de1c]
- Updated dependencies [2d8de1c]
- Updated dependencies [f882bbc]
- Updated dependencies [f882bbc]
- Updated dependencies [69f7178]
- Updated dependencies [2d8de1c]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [bf27773]
- Updated dependencies [2d8de1c]
- Updated dependencies [5f53462]
- Updated dependencies [69f7178]
- Updated dependencies [5f53462]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [ccf2ae2]
- Updated dependencies [2d8de1c]
- Updated dependencies [2d8de1c]
- Updated dependencies [2d8de1c]
- Updated dependencies [2d8de1c]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [ccf2ae2]
- Updated dependencies [5f53462]
- Updated dependencies [f882bbc]
  - akanjs@3.0.0

## 2.4.2

### Patch Changes

- Updated dependencies [6d58c7e]
- Updated dependencies [11aa655]
- Updated dependencies [25d5b15]
- Updated dependencies [11aa655]
- Updated dependencies [11aa655]
- Updated dependencies [25d5b15]
- Updated dependencies [42cf7a2]
- Updated dependencies [25d5b15]
- Updated dependencies [04cb46d]
  - akanjs@2.4.2

## 2.4.1

### Patch Changes

- Updated dependencies [473be34]
- Updated dependencies [f5bfa27]
- Updated dependencies [473be34]
- Updated dependencies [068158b]
- Updated dependencies [46a1a4a]
- Updated dependencies [90c6597]
- Updated dependencies [aca901d]
- Updated dependencies [068158b]
- Updated dependencies [cb895b7]
- Updated dependencies [f8a9bc5]
- Updated dependencies [d973712]
- Updated dependencies [068158b]
- Updated dependencies [cc3dd40]
- Updated dependencies [8a2b795]
- Updated dependencies [068158b]
- Updated dependencies [473be34]
- Updated dependencies [e5fde3b]
- Updated dependencies [473be34]
- Updated dependencies [f28466f]
- Updated dependencies [51851fa]
- Updated dependencies [1c3436f]
- Updated dependencies [128e9a3]
- Updated dependencies [a5d4a8a]
- Updated dependencies [473be34]
  - akanjs@2.4.1

## 2.4.0

### Minor Changes

- 23d43b3: Harden dev host recovery during failed builds:
  - Defer builder/backend recycle while a generation's build is still failing
  - Merge deferred invalidate batches so restarts cover every skipped change
  - Recover the builder with exponential backoff instead of giving up
  - Revive a backend that gave up once the build goes green again
  - Resurrect dev children after a failed recycle so the error overlay stays reachable
  - Enter degraded builder boot mode on compile errors and retry on the next edit
  - Announce recovered pages/css state after a degraded boot succeeds

- 18abf71: Improve dev server stability:
  - Add `isPortInUseError` utility for detecting EADDRINUSE across Bun versions
  - Stop crash-looping replicas after max boot failures in dev mode (`akan start`)
  - Handle parent IPC disconnect to prevent orphaned gateway/child processes
  - Report `wsUpstream` in ready IPC so gateway routes to the actual bound port
  - Fall back to ephemeral port when preferred WS port is in use
  - Support controlled dev-host restart on config changes (`akan.config.ts`, `tsconfig`)
  - Forward backend build-status IPC to dev host for error surfacing in HMR overlay
  - Limit backend recovery attempts (5 max) and idle until next server-side edit
  - Add integration tests for config-edit restart and boot-failure recovery

- 23d43b3: Improve the mobile Capacitor workflow:
  - Auto-declare default Capacitor plugins in the app package.json before iOS/Android launch
  - Expand mobile runtime peer dependencies and workspace-root preflight installs
  - Derive repo-scoped default bundle ids to avoid Apple portal collisions
  - Add `akan doctor --ios` to flag placeholder bundle identifiers
  - Add `--device` to `akan start ios` for non-interactive simulator/device selection
  - Prefer newer iOS runtimes and warn on SwiftUICore-incompatible simulators
  - Detect SwiftUICore dyld failures with actionable guidance
  - Select a routable LAN host for mobile live reload with override support
  - Raise Android minSdkVersion to 26 for bundled Capacitor plugins
  - Include `@capacitor-community/fcm` in push notification runtime packages
  - Resolve client port from `window.location` on the browser client

### Patch Changes

- d56a8f0: Ship Pretendard as the default font for newly created apps:
  - Bundle Pretendard woff2 files under the app template `public/fonts`
  - Declare `fonts` with `default: true` in the generated root `_layout.tsx`

- Updated dependencies [d56a8f0]
- Updated dependencies [23d43b3]
- Updated dependencies [18abf71]
- Updated dependencies [23d43b3]
  - akanjs@2.4.0

## 2.3.11

### Minor Changes

- 595390a: feat: UiOverride 시스템 및 \_overrides.tsx 지원 추가
  - `akanjs/ui/UiOverride` 추가: `Provider`, `createOverridable`, `useUiOverride`, `override` API로 UI 컴포넌트 커스터마이징 지원
  - 모든 akanjs UI 컴포넌트(Button, Modal, Select, Table 등)에 `useUiOverride()` 통합
  - 라우트 시스템에 `_overrides.tsx` 지원 추가 (routeConvention, routeTreeBuilder)
  - qualityScanner에 `_overrides.tsx` 파일 검증 로직 추가
  - 앱 예제: `apps/minimal`에 `_overrides.tsx`, `BrandModal`, `OverrideDemo` 추가
  - `apps/akan` 문서에 UI 커스터마이징 가이드 페이지 추가
  - devkit에 `no-throw-raw-error.grit` lint rule 추가
  - `PushNotificationServer.ts` 리팩토링
  - biome.json 업데이트 및 패키지 의존성 정리

### Patch Changes

- 5ce752a: enhance: add host option for staging server tests
- 5ce752a: add host option for staging server tests
- Updated dependencies [5ce752a]
- Updated dependencies [5ce752a]
- Updated dependencies [595390a]
  - akanjs@2.4.0

## 2.3.10

### Patch Changes

- b92003a: fix: cross-platform path handling using path.resolve/path.join/path.sep
- Updated dependencies [b92003a]
  - akanjs@2.3.10

## 2.3.9

### Patch Changes

- f518afd: Improve dictionary type inference and lint coverage for generated workspaces.
- 6bc2209: auto-select app when the workspace has only one app
- Updated dependencies [f518afd]
- Updated dependencies [f518afd]
  - akanjs@2.3.9

## 2.3.6

### Patch Changes

- 0a4815a: Improve `akan start` stability for incremental dev changes.
- 1919062: Pin DaisyUI to 5.5.23 so generated workspaces and published CLI artifacts avoid the 5.6.x theme resolution regression.
- Updated dependencies [0a4815a]
  - akanjs@2.3.6

## 2.3.5

### Patch Changes

- Updated dependencies
  - akanjs@2.3.5

## 2.3.2

### Patch Changes

- d6db24d: Fix dev runtime refresh for client components, dictionaries, and signal metadata while keeping regenerated server page bundles aligned with live app signal definitions.
- 1a48756: Add RSC partial navigation patch handling and supporting SSR build updates, plus benchmark harness improvements for validating production behavior.
- Updated dependencies [940d6db]
- Updated dependencies [d6db24d]
- Updated dependencies [dc60773]
- Updated dependencies [ffe68ec]
- Updated dependencies [1a48756]
- Updated dependencies [1a48756]
- Updated dependencies [1a48756]
- Updated dependencies [1a48756]
- Updated dependencies [1a48756]
- Updated dependencies [4fc2673]
  - akanjs@2.4.0

## 2.2.12

### Patch Changes

- Updated dependencies [666e46c]
- Updated dependencies [666e46c]
  - akanjs@2.2.12

## 2.2.11

### Patch Changes

- 8af7a9d: Add agent-oriented workspace context tooling, generated agent rule templates, and LLM documentation surfaces for Akan workspaces.
- 8190632: Add Akan server console support with CLI/build integration and documentation for console-oriented workflows.
- 4bce7f9: Add initial LLM discovery docs and stabilize Akan client/runtime behavior.
  - Add `/llms.txt` documentation discovery for Akan docs.
  - Add `wsConnect` support for automatic WebSocket connections.
  - Delay client bootstrap module execution until the SSR fizz stream is ready.
  - Improve route tree, HMR, fetch, store, and SSR/client runtime stability.

- Updated dependencies [8190632]
- Updated dependencies [4bce7f9]
  - akanjs@2.2.11

## 2.2.7

### Patch Changes

- Updated dependencies [bf51564]
- Updated dependencies [bf51564]
  - akanjs@2.2.7

## 2.2.5

### Patch Changes

- 5cdb05e: reverse dependency of file upload api
- Updated dependencies [d636456]
- Updated dependencies [a1ee4e8]
- Updated dependencies [5cdb05e]
- Updated dependencies [a7da50e]
  - akanjs@2.2.5

## 2.2.3

### Patch Changes

- 587cc68: fix dictionary loading
- 587cc68: fix fetchClient for setting origin with clone or fetchPolicy
- Updated dependencies [587cc68]
- Updated dependencies [587cc68]
  - akanjs@2.2.4

## 2.2.0

### Patch Changes

- Updated dependencies [cb5b07a]
- Updated dependencies [258284e]
  - akanjs@2.2.0
