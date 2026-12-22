---
"akanjs": patch
"@akanjs/devkit": patch
---

A row written between a live list's first read and its first subscription reaches the open page. The list and insight answers of a `.live()` slice carry a cursor in an `x-akan-live-read` header, the page's subscribe hands it back, and the server says whether a row the list would show was added, changed or left since. Only then does the page read the list again; opening a page where nothing was written costs no second query. It holds for a list seeded by a server render, a CSR boot, a browser-side init, a prefetched page or the navigation cache, across replicas behind the gateway or on Redis.

When the server cannot tell, the page reads the list once more: a read older than five minutes, a server started since the read, a Redis link that dropped, or a custom `WebsocketAdaptor` that does not implement the new optional `followChanges`. A slice with `cache` gets no cursor and behaves as before, and so does a client or a server of an older version. Every server that listens now receives each committed change of a model with a live slice, whether or not it holds a room of it, and keeps the last six minutes of them in at most 32 MB.

API-compatible: `WebsocketAdaptor.followChanges` and the new fields of the websocket frames are optional and `LiveChangeFeed` is a new type, so existing adaptors and callers keep compiling.
