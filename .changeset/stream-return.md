---
"akanjs": patch
"@akanjs/devkit": patch
---

An endpoint can stream a download: `query(ByteStream, …)` or `mutation(ByteStream, …)`. The handler returns a `ReadableStream<Uint8Array>`, a `Blob` or `Bun.file(...)`, or a `Response`, `ByteStream.of(source, { contentType, fileName, size, inline })` names the file, and the caller gets a `Response` whose name, type and size `ByteStream.infoOf(response)` reads. A slow reader stops the source, a caller that leaves cancels it, `timeout` covers the time to the first byte, and what fails before that byte is the endpoint's usual `Err`. `cache`, `nullable`, `[ByteStream]` and an idempotency key are refused.

A compressed streaming answer no longer queues its whole body in memory when its source is faster than its reader.

API-compatible: `ByteStream` is a new name beside `Binary`, which behaves as it did; the endpoint and fetch types gained a case for that return alone, so every other declaration and call keeps its type.
