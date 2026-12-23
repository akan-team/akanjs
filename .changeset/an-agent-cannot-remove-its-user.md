---
"akanjs": patch
---

In `libs/shared`, `removeUser` refuses an agent's token (an MCP client, a CLI), as `leaveSelf` already did: only the person
signed in on a page can delete the account.
