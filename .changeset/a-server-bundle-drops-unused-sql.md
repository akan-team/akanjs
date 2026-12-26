---
"akanjs": patch
---

The server's bundle of an app's pages is about 220 KB smaller. It held the SQL code of the database adaptors, which no
page calls. What `server.js` loads and what a browser gets stay as they were.
