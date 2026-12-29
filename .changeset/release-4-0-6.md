---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.6, a small patch. A form opens on the date its button names, and a value made for each record, such as a code, no longer repeats in the next form. On SQLite, a queue that was worked off is counted fast again, and an update of the newest match reads one row.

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
