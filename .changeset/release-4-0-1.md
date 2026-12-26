---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.1. Read **Upgrade notes** before you update a workspace that runs 4.0.0: the number is a patch, and the release still changes what an app does. It corrects places where something failed and nobody was told. Apps work in older browsers again, a form saves what its person changed, a server goes on after its database was away, a deploy cuts fewer requests, and pages and lists are faster.

**Upgrade notes**

Run `akan update`, take the new `libs/util` and `libs/shared`, then run `akan agent install` and `akan verify <app>`. The upgrade guide lists every change with what to write instead: `/docs/intro/upgrade`, "From 4.0.0 To 4.0.1".

*Check in your own code*

- **A save made from a value read before it,** such as points, stock, a list or a status that is checked. On Postgres (`cluster` mode) two requests at once can both read 100, and the later save undoes the earlier one, also inside `this.transaction()`. Code that `add-mutation` or the task sample of a new workspace made before, and code after the docs' earlier samples, saves like that. After the update write `save({ refuseOverwrite: true })`, which 4.0.0 does not have: the later save then throws 409 `base.error.changedMeanwhile`, and the transaction rolls back. On SQLite a transaction is enough, but outside one another request's write can now come between there too. `AKAN_TEST_INTERLEAVE=1 akan test <app>` shows that last kind in a test that makes two calls at once; on SQLite it cannot show the one inside a transaction.

*Removed*

- **Switches for older behaviour.** Give every endpoint `guards` (`[Public]` to open one) and set `JWT_SECRET` outside `local`: `AKAN_UNGUARDED_ENDPOINTS` and `AKAN_ALLOW_DERIVED_JWT_SECRET` are no longer read, and `SignalContext.unguardedOpen()` is gone. Write `AKAN_PUBLIC_SYNC_NAVIGATION` for `SYNC_DOMAIN`.
- **The log level `log`.** Write `info`, and `LogLevel` for `LogLevelInput`. `Logger.normalizeLevel` is gone.
- **Route files that export a function.** Write each as one `page()`, `layout()` or `rootLayout()` chain; `akan build` fails on any other, and names all of them in one run. Drop calls to `assertGuardOnChain`.
- **`@Try()` and `MethodWrapDecorator`.** Catch the error in the method, log it and return `null`.
- **Driver errors in a `catch`.** Ask `AkanError.is(error, "duplicateKey")` for `SQLITE_CONSTRAINT_UNIQUE` and `23505`, `DatabaseUnavailableError.is(error, "databaseLocked")` for `SQLITE_BUSY`, and the same with `"databaseUnreachable"` for `CONNECTION_CLOSED` and `ECONNREFUSED`. No type error shows an old check, so search your code for these words.
- **`PostgresDatabase.getConnection().client`.** Use the connection's `execute` and `prepare`. Also `await` `SolidQueue.claimJob` and `SqliteDatabase.vacuum`, which answer a promise now.

*Refused now*

- **NaN, an infinity or an invalid date** in a write: 400 `base.error.invalidField`, where `null` was stored. Write `count ? total / count : 0`.
- **A range from nothing.** `q.gt`, `q.gte`, `q.lt`, `q.lte` and `q.between` throw for `null`, `undefined` and NaN. Write `q.when(cursor != null, { score: q.gt(cursor) })`.
- **A path through a list.** The filter `{ "parts.file": id }` found nothing, and the update `{ "tags.0": "new" }` stored nothing. Keep the values in a list field of their own and ask with `q.has()`, and write the whole field.
- **An index `where` with a whole object.** Name its fields one by one.
- **A list argument of over 10,000 items.** Give it its own `{ maxItems }`.
- **A `Binary` argument that is not base64, and a missing `Upload`.** Of a data URL, send what follows the comma.
- **A misspelled setting in `akan.config.ts`,** a font list the build cannot read, a hook in a component without `"use client"`, and an edited `env/env.server.type.ts`. Each message names the file and what to write. `AppConfig` and `LibConfig` come from `akanjs`.
- **`akan create-*` over files that are there,** and a flag followed by `yes`, `no`, `on`, `off`, `1` or `0`: write `true` or `false`.

*Works differently*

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

*As you deploy*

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

*`libs/util` and `libs/shared`*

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
