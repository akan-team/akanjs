---
"akanjs": patch
---

In `libs/shared`, signing in, signing up and checking a nickname find the account through an index. They read every member
to find one by account ID, phone or nickname, so each sign-in got slower as an app grew. The indexes are made when the
server next starts.
