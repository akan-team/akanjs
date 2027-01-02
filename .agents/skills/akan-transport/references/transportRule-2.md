<!-- akan:generated -->

## Rate Limits

- **`{ rateLimit: { calls, windowMs?, by? } }` in an endpoint's signal option** counts calls per caller per window
  (`windowMs` 60 000 unless named). `by: "ip"` (the default) is checked in `SignalContext.init`, after the
  cross-site check and before the body is read, so a refused flood costs no parse at all. `by: "account"` is
  checked after the middlewares and before the guards, keyed by `accountKey(account)`; a caller it names nothing
  for — an anonymous one — is counted by address. Leaving a pubsub room is never counted, and what an open page asks
  of its reader's own fields of a live list alone draws on a second budget of the same size.
- **The answer is 429 `base.error.tooManyRequests` with `data: { seconds }`** and a `Retry-After` header; a WS
  call gets the same payload as its error frame, and the HTTP client restores a proxy's own 429 — a page, or JSON
  naming no error key of ours — under the same key (seconds from its `Retry-After`, `0` included, else 60). The first
  refusal per endpoint per process is warned once; later ones log at `debug`, so a flood does not become a log flood.
- **Keys and addresses.** The address is `context.getClientIp()` — the trusted-proxy answer, never a raw header
  from an untrusted peer. Callers whose address is unknown share one `unknown` budget (fail closed), and the first
  such call is warned about, since it usually means the proxy in front records no `X-Real-IP`/`X-Forwarded-For`
  or is not trusted (`AKAN_TRUSTED_PROXIES`). An in-process agent call that names no
  `ip` is counted by its account. A page's server-side fetches carry the visitor's address: the page
  renderer hands the RSC worker the address it resolved as `x-real-ip`, and the server-side fetch client forwards
  it on same-origin calls.
- **Counters live in the cache** (`CacheAdaptor.incr`, epoch-aligned windows), so replicas draw on one budget; a
  cache that fails falls back to counting per process, warned once. The MCP endpoint's own limiter is the same
  `RateLimiter` under its own topic, and keys an anonymous MCP caller by the same trusted address.
- **App and lib configuration** is `option.setRateLimit(...)` in `lib/option.ts`, merged in mount order with the
  app last: `budget` is the default for every endpoint that declares none (unset leaves those unlimited),
  `endpoints` overrides one by key — a lib's declared budget included — or exempts it with `false`, `accountKey`
  names who `by: "account"` counts (default: `account.id ?? sub ?? sid`; a lib whose accounts carry `self`/`me`
  should name `self.id ?? me.id`, or each session counts apart), and `enabled: false` (or `setRateLimit(false)`)
  turns budgets off for a deployment rate-limited at its edge. `rateLimit: false` on an endpoint exempts it from
  the app's `budget` only.
- **`AKAN_RATE_LIMIT`**: `off` turns every budget off whatever the code says; `on` turns them on in a `local`
  environment, where they are otherwise off; `<calls>[/<seconds>]` is the default budget wherever the code names
  none. Tests run in the `testing` environment, where budgets apply.
- **A business key is a service's own count**: `rateLimit: plug(RateLimit)` then
  ``await this.rateLimit.consume(`otp:${phone}`, { calls: 5, windowMs: 3_600_000 })``, which answers
  `{ ok: true } | { ok: false, retryAfterMs }` and is never switched off — throw the module's own `Err` with the
  wait when it refuses.
- **Rooms per socket are capped at 256, live or not** (`option.setLiveRoomLimit({ roomsPerSocket })`, merged in
  mount order with the app last; `AKAN_LIVE_ROOMS_PER_SOCKET=<count>|off` wins over it). A subscribe past the cap is
  refused with 429 `base.error.liveRoomLimit`, `data: { limit, per: "socket" }`; the rooms already held keep their events,
  subscribing a held room again does not count twice, and leaving a room or closing the socket frees its place.
- **Rooms per caller are capped at 2,000 per server process**, across its sockets (`roomsPerCaller`,
  `AKAN_LIVE_ROOMS_PER_CALLER`). The caller is `accountKey(account)`, else the address (`addressBlockOf`: an IPv4
  address, mapped or not, as itself, an IPv6 one by its /64); one whose address is unknown is bounded per socket
  only. A subscribe past it is refused the same way with `per: "caller"`, and the count drops as its sockets leave
  rooms or close. Sockets per address stay unlimited: this count bounds the rooms whatever their number.
- **Live rooms per model are capped at 50,000 per server process** (`roomsPerModel` in the same setting,
  `AKAN_LIVE_ROOMS_PER_MODEL`), counting only the rooms every write evaluates: those no equality index files and the
  invalidating ones. An indexed room is reached through its key and never counts. A new counted room past it is
  refused the same way with `per: "model"`, existing rooms keep working, and the refusal is warned at most once a
  minute per model. It is a backstop behind the per-caller cap, which about 25 distinct callers at 2,000 rooms each
  can reach; both count per server process, not across replicas.
- **A refused subscribe names its room** (`requestRoomId`) and echoes the subscribe frame's `token`, so the client
  ignores a refusal of an earlier one. Refused with 429 `liveRoomLimit`, the client drops the room, for a reconnect too,
  and calls the subscriber's `onRefused(error)` fetch policy once. Refused for a budget (`tooManyRequests`), it asks
  again after the frame's `data.seconds` (1 to 60) plus up to a second per attempt, and drops the room the same way
  after five in a row. Failed with a 5xx, it asks again after 1, 2, 4 … 60 seconds plus up to a quarter until the server
  accepts the room; the page shows nothing of it. The ack then resyncs the room as a reconnect does. A live slice whose
  room is dropped shows the error as a message, marks its list stale, and subscribes again only on its next watch.
- **Subscribe frames have a budget of their own**, over every pubsub endpoint: 1,000 a minute per websocket, counted
  before the arguments are read, and 10,000 a minute per caller (the same caller as the room cap; one whose address
  is unknown is counted per socket only), shared through the cache. A reconnect resubscribing every held room fits
  either. `option.setRateLimit({ subscribe: { perSocket, perCaller } })` changes them (`{ calls,
  windowMs? }`, or `false` to lift one; `subscribe: false` lifts both), and `AKAN_RATE_LIMIT=off` and a `local`
  environment turn them off with every other budget. A refusal is the same 429 `base.error.tooManyRequests`.

## Calling Another Server

- **A server-side `fetch.clone({ origin })` opens no websocket unless `connect: true`**, and neither does a clone
  of such a clone: it makes one-off calls to another server, and a socket it opened would reconnect forever with
  nobody to close it. It never carries the visitor's session either: a call to another origin sends only the `jwt`
  its caller gave the clone.
- **In `srvkit/`, type a clone by the calls it makes, never as the app's `Fetch`.** `Fetch` types each endpoint by
  what its service returns, so a service that uses that srvkit class closes a type cycle tsc reports as hundreds of
  errors. Declare an `interface` of those calls, load `fetch` lazily (`await import("../lib/sig")`), and cast the
  clone once: `fetch.clone({ origin }) as unknown as PeerCalls`.
- **Retry a call with `retry`, never with a loop of your own.** `fetch.clone({ origin, retry: {} })` (or a call's
  own `{ retry }`) tries again on an unreachable server, a 408/502/503/504, a 429 after its Retry-After and a 409
  `idempotencyInFlight`, backing off with jitter until the call's one deadline runs out. A mutation retries under
  one `Idempotency-Key` it mints, or the `idempotencyKey` you name, and the server runs it once per key, caller and
  arguments (Repeated Mutations above); one whose handler returns a `Response` and a call through MCP run every time. A
  mutation without a token or a session is sent once. No other error is retried, nor a mutation whose handler had begun
  when the database went away. `retry.tryTimeout` ends a try whose answer has not begun, or a query's whose body stops that long, and sends the
  next: 15 seconds for a query unless named, no limit for a mutation unless named. A query slower than that declares its
  `timeout`, which a try then waits out.
- **What a screen reads by itself** (a badge, a poll) **passes `{ untilAnswered: true }`** as its policy: the query is
  sent until the server is reached, and a refusal or the third late answer rejects. Never on what a person pressed.
- **A failure another process reported travels as itself.** A server-to-server `fetch.<endpoint>(..., { origin })`
  restores the remote `Err` — the same class, key and `data` — so a hop that rethrows it answers its own caller
  with that error and the dictionary translates it. Never wrap the catch in a `new Error`, and never re-key it as a
  `new Err` of your own: both discard what the endpoint chose to say, and a bare `Error` is generalized to
  `Internal Server Error` on the way out.
- `String(err)` and `${err}` read `Err: <key> {…data}`, the data as one line of JSON with secret-named keys masked,
  so a ``logger.warn(`…: ${String(error)}`)`` keeps the exit code or status the `Err` carried.

## Body Types And Bytes

- `.body(...)` / `.param(...)` args accept `ConstantFieldTypeInput` only: scalars, model refs, or `enumOf(...)`.
  Numbers are `Int` or `Float` — `Number` is rejected (`pkgs/akanjs/signal/endpointInfo.ts`).
- **A model or scalar argument is checked against the request schema on every transport**: a wrong JSON type, a
  value outside its enum or a missing required field answers 400 with `data.name` naming the path
  (`data.items.2.price`); a defaulted field may be left out, an undeclared key is dropped, and a stored model's input
  keeps an absent field absent.
- **`Upload` is valid only inside a mutation flagged for file upload**:
  `mutation([cnst.File], { fileUpload: true }).body("files", [Upload])`, as the `file` module does. It is not a
  model field type. The other body args of such a mutation arrive typed as in a JSON body. A file's `type` on the
  server is what its name implies, not its bytes — check the bytes when the type matters.
- **`Binary` is raw bytes on the wire.** It is `Uint8Array` on both sides — a Node `Buffer` is one, so a server
  handler may pass one straight in — and it accepts base64 in either direction, so the same declaration serves a
  JSON body and a binary frame. A `Binary` return travels as base64 in an HTTP body. It is never a model field
  (`fieldRule`).
- **Never send bytes as `Any`.** `Any` passes a `Buffer` through untouched and `JSON.stringify` then spells it
  `{ type: "Buffer", data: number[] }`, which `JSON.parse` never restores; the result is 3.6x the wire and a shape
  that only breaks at the first byte-offset read. A return declared `Any` that turns out to be bytes fails instead
  of reaching the caller as `{}`, and MCP refuses a `Binary` return for the same reason it refuses `Any`.
- **A large download is `query(ByteStream, …)`**, never one `Binary` body. The handler returns a
  `ReadableStream<Uint8Array>`, a `Blob` / `Bun.file(...)` or a `Response`; `ByteStream.of(source, { contentType,
  fileName, size, inline })` names the file, saved unless `inline: true`, which is only for files the app made. The
  caller gets a `Response`: `ByteStream.infoOf(response)` reads its name, type and size, and `response.body.cancel()`
  or `signal` stops the source. `timeout` and `Err` hold until the first byte; a later failure breaks the transfer.
  `cache`, `nullable`, `[ByteStream]` and `idempotencyKey` are refused.

## Binary Pubsub

- **`pubsub(Binary)` sends its payload in a websocket binary frame**, skipping the JSON `{ type: "pub" }`
  envelope and the base64 a JSON wire would need. The client's subscribe callback receives a `Uint8Array`.
  Nothing else is declared: the return type is the whole switch, and text and binary frames coexist on one
  socket, so every JSON endpoint is untouched. The optimization applies only when the **whole** return is
  `Binary` — `[Binary]`, or a `Binary` inside a model, falls back to base64.
- **A declared `Binary` room coalesces under backpressure**: while a socket cannot keep up the room keeps only its
  newest frame and drops the rest, which is what a telemetry or video stream wants. Declare
  `pubsub(Binary, { backpressure: "queue" })` when the frames are a sequence a subscriber must see in full, such as
  deltas against a base it already holds; a subscriber further behind than `AKAN_WS_BACKPRESSURE_LIMIT` (1 MiB) is
  then disconnected. Coalescing is keyed by the endpoint, not carried with the frame, so this process, an IPC deliver
  and a Redis fan-out all reach the same answer. Coalesced frames are counted in `pubsubCoalesceCount` on the
  replica's metrics report.
- **A `pubsub(Any)` that happens to carry bytes is framed too, and warns once.** `Any` passes a `Buffer` through
  untouched, so the transport sees bytes and sends them whole rather than as a number array — an undeclared
  publisher is fixed rather than left corrupt. It is still not the contract: it queues rather than coalescing
  (nobody declared lossy delivery for that room), and a Redis fan-out still JSON-stringifies it. Declare
  `Binary`.
- The federation gateway relays a binary frame unchanged, and Bun IPC carries bytes as bytes, so the only hop
  that needed teaching was the socket itself. A cross-server (Redis) fan-out encodes it as protobuf `bytes`.

## Calls From Another Service

- **A webhook's signature covers the raw body**, so its mutation declares no `.body()`, which would have read it:
  `.with(Req)`, `await req.text()`, then a `srvkit/` adapter checks the signature (`timingSafeEqual`), the time and that
  the secret is set before anything is parsed.
- **It is delivered twice, at once and out of order**: one row whose id derives from the event's id
  (`upsertById(row, { where: { status: "received" } })`), then a queued job closes the row and does the work in one
  `this.transaction`.
- **`{ crossSite: true }` lets another site's page post a form to one mutation**, a payment page's return. No cookie
  reaches it from any caller, so what it changes rests on a signature. `option.setCrossSite` trusts an origin app-wide.

## Mutation HTTP Verb

- A `mutation` is `POST`. `{ method: "PATCH" | "PUT" | "DELETE" }` moves it, and one path may carry several verbs
  — a `query` GET and a `mutation` POST on the same custom `path` are mounted side by side. Two endpoints claiming
  the same path **and** verb fail the boot rather than silently shadowing one another.
- Reach for it only when a foreign wire protocol forces the verb (a client you cannot change that sends
  `PATCH /rest/v1/<table>`). Akan's own `fetch.*` client, the OpenAPI document, and the API explorer all follow
  whatever is declared, so nothing needs restating per caller.
