---
"akanjs": patch
---

fix: a build made for `local` and run with `bun main.js` shows who is signed in

`akan build` without `--env` builds for `local`, and the server that `bun main.js` starts from it runs in the mode
`cloud`. It named its session cookies `__Host-…`, while the page looked for the name a local server uses, so a person who
had signed in was shown as signed out.

The server now tells its page which name it uses, where the two differ. A browser that keeps no such cookie over plain
HTTP, as Safari on `http://localhost`, goes by the plain name as before, so use another browser there, or HTTPS.
