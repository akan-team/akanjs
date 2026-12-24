---
"akanjs": patch
---

`@libs/shared`: a page whose `Auth.User` or `Auth.Admin` could not reach the server keeps the account it shows. Any failed
read used to count as signed out, so a moment without a network emptied `st.use.self()`. The server's own refusal (401,
403, or 404 for a removed account) still clears it.
