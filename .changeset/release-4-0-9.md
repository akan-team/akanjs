---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.9, a patch. A list stays right as people go between pages, in an app and in a browser. `akan start` takes in what a colleague pushed, and leaves a server that already runs alone. A server on a machine of your own says what stopped its start, and its pages stream through nginx. Unread badges and the place of somebody who reads back hold in a busy chat, and the in-page assistant writes a long answer without stopping the page.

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
