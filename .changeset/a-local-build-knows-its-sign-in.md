---
"akanjs": patch
---

fix: a build made for `local` and run with `bun main.js` shows who is signed in

`akan build` without `--env` builds for `local`, and the server that `bun main.js` starts from it runs in the mode
`cloud`. It named its session cookies `__Host-…`, while the page looked for the name a local server uses. So a person who
had signed in was shown as signed out until the page asked the server, and what the page wrote itself went unread.

The server now tells its page which name it uses, where the two differ. Safari keeps no such cookie over plain
`http://localhost`, so use another browser there, or HTTPS.
