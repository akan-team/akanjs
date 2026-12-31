---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.8, a small patch. The scaffold commands refuse what would not run, and what they write passes `akan verify`. A refused save names its field, and a refused list names its row. An app built for `local` shows who is signed in. A native app's page can call its server without a CORS preflight, where the server allows it.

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
