---
"akanjs": patch
---

When a replica dies, the gateway sends its requests to another one instead of answering them `503` or `502`:

- A request that could not reach the dead replica goes to one that is ready, a write with its body too, since nothing of
  it was sent. With no other replica it waits for the restart (`AKAN_UPSTREAM_WAIT_MS`), as one that finds none ready
  already did. The exception is a JSON body sent in chunks without a `content-length`, which is still `503`.
- A `GET` or `HEAD` whose replica closed the connection before answering is asked of one other replica, once. A write is
  never sent twice and still answers `502`.
- `upstream is unreachable` is logged once per dead replica, not once per request.
