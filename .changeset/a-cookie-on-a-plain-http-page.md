---
"akanjs": patch
---

In Safari, `setCookie()` on a plain `http:` page, `localhost` included, kept nothing: Safari drops a `Secure` cookie
such a page writes and says nothing. The picked theme was gone after a reload, and a sign-in through another service
lost its way back. There the cookie is written without `Secure` now; an `https:` page is as before.

API-compatible: `secure` still takes `true` and `false`, and only its default follows the page.
