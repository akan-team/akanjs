---
"akanjs": patch
"@akanjs/devkit": patch
---

What a page or a server sends arrives as it was sent, and a call that failed is told as failed.

- **A `Map` field.** A model with one can be saved from a form, answers its create and its update, and can be pointed at by
  another record; each of these failed with `value.entries is not a function`, some after the row was stored. A handler
  whose argument holds such a field is handed a `Map`, as its type says. It was a plain object: code that worked around
  it with `stat.byDay["mon"]` or `Object.entries(stat.byDay)` writes `stat.byDay.get("mon")` and `[...stat.byDay]`.
  What is stored and what is sent stay the same.
- **A date in a query or a path** keeps its milliseconds, so a list read by a date no longer repeats or leaves out the row
  at its edge. It is sent as `2026-01-01T00:00:00.400Z`; it was the caller's own spelling, with its time zone.
- **An `[Any]` argument of a query** arrives as it was sent and not one level too deep: a handler that unwrapped it with
  `items[0]` takes `items`. A list of lists and an embedded scalar, which were always refused, can be sent. A call
  written by hand gives such a list as one JSON array (`?items=[1,2]`) or one JSON value a time (`?items=1&items=2`).
  A path value of `.` or `..`, which called another address, is refused before the call with `base.error.invalidArgument`.
- **A server that gets an odd answer from the server it calls** (a page instead of an answer, 204, half of a body) answers
  502 to its own caller. It answered the 200 it had got, and the page took the error for the record. In code that catches
  `base.error.unexpectedResponse`, `error.statusCode` is 502 where it was the odd answer's 2xx or 3xx; that one is in
  `error.data.status`, as before. Any other error thrown with a status outside 400 to 599 answers 500.
- **`RestClient`: an outside service that refuses the app**, when nothing caught it, is this server's 502 and reaches
  `setErrorReporter`. Its own 401 told a signed-in visitor that the session was over, and its 404 that the page was gone.
  What your code catches is the same: `error.statusCode` is the outside status and `error.message` the body. `error.data`
  is new and holds both, with the `method` and the `host`. An endpoint that should go on answering the outside status
  throws an `Err` of its own with it. The log line and the report name the method, the host and the status, as in
  `GET api.example.com answered 404`; where the body is wanted there too, catch the error and log its `message`. Every JSON
  type is parsed (`application/vnd.api+json` came as text), and an empty JSON body is `undefined`.
- **A mutation of a visitor with no session is sent once**, whatever `retry` says: a 4.0.0 server keeps no `Idempotency-Key`
  for a caller it cannot name, so a second try could run the handler twice. A server that calls another one gives its
  clone a `jwt`, or the call a `token`, to have its mutations retried. A key of more than 256 characters answers 400; it
  was dropped, and the call ran every time.
- **`ProtobufCompressor`** keeps a `Float` and an `Int` exact, and takes a list of lists; `JsonCompressor` keeps the entries of
  a `Map`. What an earlier `ProtobufCompressor` wrote for a type with a `Float` cannot be read by this one, nor the other
  way round: the read throws, and a list of `Float` can come back as other numbers. An app that stores such bytes writes
  them again, or clears the cache that holds them, as it updates. What `JsonCompressor` wrote is read as before.

API-compatible: `RestRequestError.data` is typed where it was `unknown`, and `RestRefusal` is new.
