---
"akanjs": patch
---

A live list no longer shows everybody what a stranger would see in a field that is the reader's own. A `resolveField` that takes `Self`, such as the unread count of a room, was worked out for nobody when a write was pushed, so each new message set the unread badge of every member to 0 until the list was read again. The list now keeps the value it has, shows the rest of the change at once, and reads its rows again shortly after for the new value, without counting them anew. A row that the change brings into the page from below it is read again too.

Where such a handler takes for granted that somebody asks, or a row cannot be read whole for another reason, the write reached no live list at all. The lists are now read again instead, and the server log says why.

API-compatible: a live event names the fields it holds no value of for the reader in one more optional field, which older pages pass over.
