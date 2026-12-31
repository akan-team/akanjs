---
"akanjs": patch
---

fix: an open tab is not read again where the server renews the session of the same person

Since 4.0.8, a user beside an admin saw the page read once more, with an `akan:auth`, as the server renewed their ended
session with the next page. Now only somebody else's session does that.
