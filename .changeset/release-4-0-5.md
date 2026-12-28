---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.5, a small patch. Live lists and rooms come back by themselves after a token was renewed or a server failed for a moment. On SQLite, lists that ask for an empty field read fewer rows. Pages a server draws load less JavaScript. Nothing in your code has to change.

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
