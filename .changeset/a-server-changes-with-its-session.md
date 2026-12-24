---
"akanjs": patch
---

`setServerOrigin(origin, { jwt, href })` changes the server a native app calls, the session there and the page on screen
in one step. A sign-in on another server had a moment without a session: the app switched first and signed in after, so
what the page on screen asked in between was refused, its guard led back to the home server, and now and then a blank
page stayed. Get the session first, by a call that names its server, then change everything at once:

```ts
const { jwt, refreshToken } = await fetch.enterWithTicket(ticket, { origin: `${origin}/api` });
await setServerOrigin(origin, { jwt, href: "/inbox", persist: true });
```

`jwt: null` signs out there, and without `jwt` the token kept for that server comes back as before. A navigation guard
that refuses the move keeps the server too. `akan:origin` and `akan:auth` are each told once, with everything in place.

A page drawn for the server the app has left no longer asks the next one, under the page in front or on its way out: it
is asked again when the visitor is on it. A page or a guard whose question the switch cut off asks the next server
instead of showing an error, the same address on another server is drawn afresh, a `cache` route's too, and a call that
names its server with `origin` is no longer abandoned by a switch.

API-compatible: `SetServerOriginOption` gains the optional `jwt` and `href`, `CsrStackAccount` the optional `server` and `leaving.entryId`.
