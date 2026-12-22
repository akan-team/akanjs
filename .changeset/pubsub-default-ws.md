---
"akanjs": patch
"@akanjs/devkit": patch
---

A `pubsub` handler receives `Ws` as its last argument without `.with(Ws)`, and a `pubsub` with nothing to do on subscribe needs no `.exec()`: a subscribe still runs the guards, parses the room arguments and joins. A handler that writes `.with(Ws)` keeps its argument list. A `query`, `mutation` or `message` with no `.exec()`, which already failed on every call, is now a type error naming its key and a warning at boot.

API-compatible: every endpoint with an `.exec()` keeps compiling, since a handler may ignore the extra last argument and `.with(Ws)` still decides where `Ws` goes; the endpoint types gained names and lost none. The one exception is a helper that hands `endpoint()` a builder of its own generic type parameter: take `EndpointBuilder` there instead.
