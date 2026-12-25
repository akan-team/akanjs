---
"akanjs": patch
---

The tabs of one origin act for one account. When `setAuth` or `resetAuth` changes who is signed in, every other open tab
drops the token it held, reconnects its socket on the new credential, fires `akan:auth` and renders its page again with
its guards, so a page of the account that signed out no longer stays up, and its rooms no longer deliver. A page that
comes back from the back/forward cache does the same. A token refresh of the same account moves no tab, also when it
brings a new nickname, picture or role: a claim that carries an `id` counts by that alone. `resetAuth` also
gives up this tab's own socket when the server held the session in an HttpOnly cookie; call it after the server's
sign-out answered, as before.

`persist(...)` state follows what another tab saved: it is one value for every open tab now, where each tab had its own.
A value that must differ per tab belongs in `session(...)`.

API-compatible: no declaration changes; a tab now hears of what another one did.
