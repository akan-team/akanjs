---
"akanjs": patch
"@akanjs/devkit": patch
---

A page can be taken out of the page cache before its time runs out. `PageCacheControl.invalidate({ tags, paths })`, an
adaptor beside `EndpointCacheControl`, drops pages on every server: over Redis, or through the gateway to its replicas.
Inside a transaction it waits for the commit. A path is written without language or base path, and covers every language
and everything under it.

A page or layout names its tags and its own time with `.config({ pageCache: { ttl: 3_600_000, tags: ["blog"] } })`. The
time is in milliseconds and may be longer than the server's 30 seconds. A page without the option is kept as before.

`EndpointCacheControl.invalidate` waits for the commit too when it is called inside a transaction, and drops nothing when
that rolls back. It went out at once, so a call that came before the commit stored the old answer again for its whole time.

A page that was being drawn while it was dropped is no longer stored. HTML made from a stored page result is kept for the
time that result has left, where it could be shown for up to twice its time.

API-compatible: `PageCacheControl`, `PageCacheDrop`, `PageCacheConfig` and `PageConfig.pageCache` are new, and
`EndpointCacheControl` plugs the database too. `WebsocketAdaptor`
gains the optional `publishPageDrop` and `onPageDrop`; an adaptor of your own without them drops no page, and `invalidate`
answers `false`.
