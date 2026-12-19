---
"akanjs": patch
---

A phone app the system ended in the background, or whose Android WebView was made again, no longer starts over on its index page when it is opened again: within six hours of being left, by the account signed in now, it opens on the stack it had, each page drawn when it is shown. The stack is kept in `localStorage` as well as `sessionStorage` in a native app, saved again as the app is left, and a launch deep link still lays its own stack. Past six hours, signed out, or as another account, the app starts on its index page as before. `CsrStack.resumeLimitMs` holds the limit.
