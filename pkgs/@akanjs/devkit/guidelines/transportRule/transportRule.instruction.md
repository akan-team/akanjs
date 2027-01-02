# Transport Rule — Guards, Sockets, Deadlines, Rate Limits, Server-To-Server Calls, Bytes, HTTP Verbs

How a call reaches a signal: what a guard may read on either transport, how a websocket carries its credential
and its per-connection state, how long a call may take and what it may cache or count, how one server calls
another, which body types and bytes cross the wire, when a pubsub payload leaves JSON for a binary frame, and which
HTTP verb a mutation is mounted under. `conventions` carries the invariants — this is the full contract behind them.

## Guards And Transports

- Guards run on both HTTP and websocket calls. Read the caller with `context.get<T>("account")` (`pkgs/akanjs/signal/signalContext.ts`) instead of branching on `getHttpContext()` / `getWebSocketContext()`.
- Slice-level `guards` only reach the generated query/mutation endpoints. A `pubsub`/`message` endpoint declares none unless it names its own `guards` in its signal option.
- **An endpoint that declares no guards is refused** — 403 over HTTP and WebSocket, and MCP neither lists nor runs
  it: a named slice's `init()`, a root slice, a `pubsub`/`message`/`query`/`mutation`. Local operation names each in a boot `warn`;
  anywhere else the boot fails, so the deploy does. Write `guards: [Public]` to keep one open on purpose.
- **A generated verb is taken off HTTP with `guards: { cru: false }`** (or `get`/`create`/`update`/`remove:
  false`), and a verb whose guards resolve to none is not mounted at all. `mcp: { cru: false }` does **not** do
  this: it keeps the verbs off the agent shelf while HTTP serves them to whoever passes their guards.
- A pubsub room is authorized once, at subscribe. When a socket's credential changes the framework re-runs each room's guards and unsubscribes the ones that now fail (`SignalResolver.revalidateWsRooms`), so guards must stay side-effect free and safe to re-run. **A right lost without a credential change (removed from a team, blocked) is said by the app**, after the write: `WsCredentialRevocation.recheckRooms({ "self.id": [userId] })` from `akanjs/server` runs the guards again on every server and keeps the sockets open. A live slice's `.with()` arguments and its function run again with them, and a room whose query is another by now is joined anew by its page: write nothing in that function; each key is a claim of the socket's token, dotted for a nested one. Unsaid, the room is held until the token is renewed or expires, or for up to an hour where it never expires. Each re-check runs on a fresh `SignalContext`, so a guard that memoizes per context answers anew.
- **Arguments are parsed after the `"account"` guards** (`SignalContext.init` reads the body, `exec` parses): the order is middlewares → `account` guards → parse → `resource` guards → internal arguments → handler, whatever order `guards: [...]` lists them in. A caller an account guard refuses never reaches a scalar parser, which is what keeps a slow parser from being a pre-auth denial of service. A guard or middleware that reads `context.args` / `getArg()` earlier still gets the value, parsed on first read — a mismarked account guard keeps working. One visible consequence: an unauthenticated call with a malformed argument answers 401/403 instead of 400.
- A websocket carries its credential in the handshake snapshot on `ws.data` (`AppWsData`); clients that hold the token in memory send it with `fetch.setJwt(...)`, which forwards an auth frame over the socket.
- **Never read the caller's IP off the socket or the request peer — take `.with(Ip)`.** Whenever a federation
  gateway is in front, `ws.remoteAddress` and the child's own peer are the *gateway* (`127.0.0.1`) for every
  caller and for the whole life of every socket. `Ip` reads forwarded headers only from a trusted peer — loopback,
  a unix socket, and the private ranges until `AKAN_TRUSTED_PROXIES` (CIDRs or addresses, plus `private`, `none`,
  `*`) replaces them; any other peer is the caller itself. Unset or `*`, it reads `x-real-ip`, else the leftmost
  `x-forwarded-for` entry. A list walks `x-forwarded-for` from the nearest hop to the first untrusted address and
  reads `x-real-ip` only without one — so list the load balancer's and ingress controller's own addresses (or a CIDR
  holding only them), and have the proxy set or append `X-Forwarded-For` rather than pass the client's through.
  `private` lets any pod in those ranges name any caller: pair it with a NetworkPolicy admitting only the ingress.
  From any other peer `x-forwarded-host` / `-proto` / `-port` are dropped before a route runs, so a public proxy
  that rewrites `Host` must be listed, or the browser's mutations fail the cross-site check.
  The gateway hands its children the one address it resolved; `context.getClientIp()` is the same answer inside a
  guard or middleware, and `getClientIp({ proxies })` judges it by another list in the same words (`null`: refuse).
  It arrives in one canonical spelling, unwrapped from its `::ffff:` IPv4-mapped form, so it can address a `udp4`
  socket too, and it is `null`, never a placeholder, when genuinely unknown. The gateway also forwards the
  client port (`x-forwarded-port`, read with `context.getClientPort()`), host and protocol, each taken from the
  request only when its peer is trusted.
- **A device or another server proves itself with a machine token.** `MachineToken.issue({ kind, id, version },
  { expiresAt? })` in `akanjs/server` signs an EdDSA JWT (`typ: akan-machine+jwt`, `aud: <app>/<environment>`) with
  `AKAN_MACHINE_PRIVATE_KEY`; it never expires unless asked. `akan machine-keygen <file>` writes that key to a file
  and prints only the public one. A server with either key (`AKAN_MACHINE_PRIVATE_KEY` or
  `AKAN_MACHINE_PUBLIC_KEY`) verifies the bearer of every call — HTTP, and the
  websocket's auth frame — after every lib middleware, and sets `account.machine = { kind, id, version }` from a
  verified token; it takes off a `machine` any other middleware or a session's claims put there, so a staff token
  can never pass for one, and a session middleware already reads the EdDSA token as anonymous. `.with(Machine)` hands
  the identity (401 without one; `{ nullable: true }` takes `null`), and a pubsub room's guards see it on subscribe
  and on every credential change. Revocation is the app's: a guard compares `machine.version` with the record's
  `tokenVersion`, which a removal or a reinstall bumps, and refuses with a keyed `Err` (Writing A Guard). Renewing
  is another `issue` with the same `version` and a later `expiresAt`, from an endpoint that guard admits. An
  endpoint taking `.with(Machine)` on a server with no key is an error at boot. The calling side is `fetch.clone({ origin, jwt: token, connect: true })`.
- **Every socket carries a `socketId`, and only the framework mints one.** `AppWsData` assigns it at the handshake, and the `Ws` internal arg hands it over as `{ ws, socketId, subscribe, on, off }` — a `pubsub` handler gets that last, a `message` handler names `.with(Ws)`. A `pubsub` with nothing to do on subscribe needs no `.exec()`. Never mint your own from `ws.data`: the room bookkeeping keys on the framework's id, and a second one fails to match it silently. It identifies a **connection**, not a caller — a reconnect gets a new id and the federation gateway's own socket is a different one — so per-user state keys on the account, never on this.

- **A socket that dropped comes back on a backoff, and asks for what it missed.** The client waits 1 s doubling to
  30 s, cut at random so a deploy's dropped clients return apart; `fetch.clone({ ws: { reconnect: { min, max, jitter,
  maxAttempts } | false, headers, tls, onStateChange, onRevoked, onError } })` (or `fetch.instance.configureWs(…)`)
  tunes it, and a server-side client sends `headers` and its token with the upgrade. A server numbers the JSON frames
  each room delivers (`seq`); a client drops a repeat, and a hole — a frame dropped under backpressure — calls the
  room's `onResync`. A resubscribe names its last frame (`since`): a server that saw every publish (a solo process)
  replays what followed it ahead of the ack, and otherwise answers a gap, which calls `onResync` as before. Binary
  rooms are not numbered. A server on Redis whose link to the app's other servers drops and returns sends each room a
  `resync` frame once Redis hands it the room's events again, which calls `onResync` too (a live room refetches
  instead), since what other servers published meanwhile never reached it.
- **A live list also catches what was written between its first read and its first subscribe.** A `.live()` slice's
  answers carry a cursor in `x-akan-live-read`, which the subscribe hands back, and the list is read again only when
  a row it shows was written since, or the server cannot tell: a read over five minutes old, a restart, a custom
  `WebsocketAdaptor` without `followChanges`. A slice with `cache` has no cursor. A room the app subscribes itself has
  none either: refetch what it shows in `onJoined`, called once the server accepts the first subscribe, and in
  `onResync`.
- **A cleanup registered with `ws.on("disconnect" | "unsubscribe", fn)` is scoped to the call that registered it.**
  From a `pubsub` subscribe it belongs to that room — `unsubscribe` runs when the client leaves it or a credential
  change revokes it, `disconnect` when the socket closes while still subscribed — so a room already left runs
  neither again, and cleanup that must happen either way registers for both. From a `message` handler it belongs to
  the socket and runs at close, one for each call: a handler called over and over names a key,
  ``ws.on("disconnect", fn, `typing:${chatId}`)``, which replaces what that endpoint registered under it before. A
  socket holding more than 10,000 is closed, which runs them. A handler that throws is logged and never blocks the
  rest of the teardown.
- **Events keep the order of the writes behind them**, however long each takes to resolve: those of one document in
  the order its writes finished on that server, post hooks included, and the frames of one `pubsub` room as they were
  published. One still resolving after ten seconds is passed by those behind it: a live list is then read again, and a
  `pubsub` frame goes out late. Two writes of one document that overlap may be heard in either order: a live list has
  the document read once more then and ends at what is stored, a `pubsub` frame does not.
- **A subscribe the client leaves before it finishes joins nothing.** When an `unsubscribe` for the room, or the
  socket's close, arrives while the subscribe is still running, the subscribe answers `subscribe: false` and runs its
  `unsubscribe` cleanup (and its `disconnect` one when the socket closed) instead of joining the room.
- **A send from the browser drops the reads it may have made stale.** A mutation, an upload or a `message` sent
  through `fetch` ends the sharing of queries already in flight and drops the pages a `Link` prefetched, so the next
  read asks again; only this tab's own sends count. A send that changes nothing anyone reads back — typing status, a
  cursor move — passes `{ keepsReads: true }` after its arguments (`fetch.typing(chatId, { keepsReads: true })`), or
  a chatty endpoint keeps every prefetch from surviving. A read receipt changes an unread count and passes nothing.

## Writing A Guard

- **Resource guards are `Can<Verb><Model>` classes in `srvkit/guards.ts`** that `implements Guard` with an
  `async canPass(context)`. They **fail closed**: no resource named ⇒ `false`; a load that throws ⇒ `logger.warn`
  then `false`. Admin bypass goes first.
- **To tell the caller why, throw instead of returning `false`.** `false` is a bare 403; a module-keyed
  `throw new Err.Forbidden("device.error.revoked")` from `canPass` reaches the client with its key, so a revoked
  device knows to pair again. List it under the endpoint's `errors: { 403: [...] }`, and key only what the caller
  may learn.
- **Keep `static name = "User";` on guard classes.** `fetch` serializes guard names and the API explorer filters
  on them; it looks like dead code, and deleting it breaks the UI. Comment it so the next reader knows.
- **Every guard class declares `static scope: GuardScope`, required with no default.** `"account"` means the
  verdict reads the caller and nothing about the call, so it can be evaluated with no arguments — which is what
  lets an MCP listing hide what this caller certainly cannot use. `"resource"` means it needs the call's arguments
  (`context.getArg()`) and fails closed without them, so it is never evaluated for a listing: the entry stays
  visible and is stopped at call time. Getting it wrong is not a type error, so the marker is mandatory rather than
  defaulted — `SignedIn` / `Admin` / role checks are `"account"`, and every `Can<Verb><Model>` is `"resource"`.
  What a mismarked guard does to a listing, and `static agents = false` on `Person`: `mcpRule`.
- **Guards ship with the library that owns the model** and are imported by its own signals through the package
  path, so a mounting app inherits authorization and cannot forget it.
- The acting user arrives via `.with(Self)` / `.with(CurrentUserId)` / `.with(Me)`; never trust a client-supplied
  id. Services re-check ownership even when a guard already gated the call — two independent gates.
- `srvkit/guards.ts` earns real comments: explain what would leak without each guard.

## Request Deadlines

- **`{ timeout: <ms> }` in an endpoint's signal option is the whole configuration surface**, and it reaches both
  ends of the call. Server side, the `Timeout` middleware races the handler against it and answers
  `base.error.gatewayTimeout` (504) once it is spent. Client side, `FetchSerializer` ships the value on the
  serialized endpoint and `fetch.<endpoint>()` uses it as that call's deadline — every retry of the call and every
  wait between them included — so the browser does not abandon a call the server is still allowed to be working on.
- **The middleware is registered by default and has no default of its own.** An endpoint that declares no
  `timeout` is passed straight through.
- **Without a declaration the client's own default applies — 30 seconds** (`DEFAULT_TIMEOUT_MS`,
  `fetch/client/httpClient.ts`), and the server imposes nothing. Nothing else bounds a request: `Bun.serve` runs
  with `idleTimeout: 0`, so a long call is only ever ended by one of these two. An endpoint whose real work runs
  longer — provisioning, a firmware flow, an external orchestration — therefore has to declare one, or it dies
  mid-flight with a transport error that does not say whether the server ever received it.
- **Precedence is caller, then endpoint, then client default.** `fetch.x(…, { timeout: 5_000 })` overrides what
  the endpoint declared; `{ timeout: false }` waits as long as the runtime will. An app moves its own default
  with `fetch.instance.setTimeout(ms)` — `lib/useClient.ts` is generated, so the `timeout` option on
  `FetchClient.build` belongs to the template that writes it, not to app code.
- **A file upload takes none of those defaults**: a large body on a slow uplink is a request that is working. From a
  page it goes by `XMLHttpRequest` and ends as on a lost line once neither it nor another upload there has sent a part
  for a minute. After the last byte the server has ten minutes to answer, or the endpoint's `timeout` where that is
  longer, and two small requests in a row that it leaves unanswered end it before.
- **The deadline answers the caller; it does not undo the call.** `Promise.race` cannot cancel `next()`, so a
  handler that timed out keeps running and keeps writing. Reach for a `timeout` to bound what a *caller* waits
  for, not to bound an effect — make a write that may land after the 504 idempotent, or check the clock inside
  long work. What it throws after the 504 is logged and reported under the call's trace id.
- **On an `internal` the same option fails the run**: a cron, interval or queue job past it lets go of its lease or
  its worker, is logged and reported as `jobTimeout`, and spends its attempt. Without one, a call that never returns
  stops the schedule or the queue behind it. The handler goes on here too, so the next run may find it still at work.
- The failure is the same `base.error.gatewayTimeout` key whichever side gave up, so the user reads one sentence
  in their own language either way. What differs is the status code — 504 from the server's middleware, 408 from
  the client's own abort — and nothing downstream branches on that.

## Cached Answers

- **`{ cache: <ms> }` in an endpoint's signal option is the whole cache surface.**
- **Only a `query` that takes no internal argument may carry one.** It answers the same thing to everyone who may
  read it, which is the only answer a shared entry can hold. One that takes `.with(Self)` answers per caller, so it
  and every `mutation` are named once in the log and left uncached.
- **The guards run before every hit.** The lookup sits after every middleware, the guards and the internal arguments,
  so a hit reaches only a caller the guards admitted. Shared is not public.
- **The entry is the handler's result, not the response.** `resolveReturn` still runs per call on it: field masking,
  `hidden`/`secret` stripping and relation resolution are never cached, and a relation still costs its own load.
- **A hit hands `resolveReturn` an instance of the declared return model**, its `Map`s, bytes and dates kept, so a
  `resolveField` reads the same values on a hit as on a miss. It is not the service's document: a method only the
  document has is missing on a hit, and a `Light` return shows its light fields only. The entry holds `hidden` and
  `secret` values for its TTL.
- **A write drops the answers it made stale.** Plug the adaptor into the service and call it after the write:

  ```ts
  export class BannerService extends serve(db.banner, ({ plug }) => ({
    endpointCache: plug(EndpointCacheControl),
    pageCache: plug(PageCacheControl),
  })) {
    override async _postUpdate(banner: db.Banner) {
      await this.endpointCache.invalidate("bannerListInPublic");
      await this.endpointCache.invalidate("bannerInsightInPublic");
      await this.pageCache.invalidate({ tags: ["banner"] });
      return banner;
    }
  }
  ```

  `invalidate(endpoint)` drops every cached answer of that endpoint, across instances. A slice's `init({ cache })`
  caches its `<model>Insight<Slice>` as well as its list, so drop both or the count stays stale.
  `invalidate(endpoint, args)` drops the one call with those arguments: pass every declared argument in order as the
  endpoint receives it, `null` for an omitted search one. A slice list also carries `skip` / `limit` / `sort`, so
  drop it with the endpoint-wide form. A mismatched list misses silently and still answers `true`.
- **The pages made of them go last**, by the tags a page or layout names in
  `.config({ pageCache: { ttl: 3_600_000, tags: ["banner"] } })`, or by `{ paths: ["/banner"] }`: no language, and all
  under it. In a transaction both wait for the commit.
- **How it is keyed:** every entry key carries its endpoint's generation, a token the endpoint-wide form replaces, so a
  miss already running then writes where nobody reads. **A `{ cache }` TTL is capped at one day**, the generation's
  life. Entries under an old token stay in the cache until their own TTL, and a Redis that BullMQ shares has to run
  `noeviction`, so nothing frees them early: give an endpoint you invalidate often a short TTL. The one-call form
  leaves a marker for ten minutes, so a miss already running for those arguments writes nothing. It answers `false`
  (logged as an error) when the cache failed.
- **What one endpoint stores is bounded**: 1 GiB within one lifetime of its answers, dropped ones included, and 16 MiB
  an answer (`AKAN_ENDPOINT_CACHE_MAX_BYTES`, `AKAN_ENDPOINT_CACHE_MAX_ANSWER_BYTES`), past which the handler answers
  and the log says so. Each set of arguments is an entry: where anybody may choose them, declare a `rateLimit` too.
- **A cache backend that is down does not take the endpoint down.** A failed read is warned and the call runs
  uncached; a failed write is warned and dropped.
- A call runs the cross-site check and an `ip` rate limit, then the body read, then the default middleware chain
  `Logging → Timeout → <lib middlewares>`, and inside it an `account` rate limit → account guards → argument
  parse → resource guards → internal arguments → cache → handler: a hung cache backend is bounded by the same
  deadline as the handler it stands in for.

## Repeated Mutations

- **A mutation sent again under the same `Idempotency-Key` header runs once.** The key is checked after the
  resource guards and the internal arguments, and is scoped to the endpoint, the caller and a digest of the
  arguments, so no caller's key hands another its answer. A repeat during the first run answers 409
  `base.error.idempotencyInFlight`, and a key over 256 characters 400.
- **A repeat answers the first response as it was sent** — resolved, masked and serialized — for 24 hours. Only
  that wire form is kept, so no `hidden` or `secret` field reaches the cache.
- A handler that throws frees the key, so a repeat runs it again. A failure after the handler returned is kept and
  replayed instead, a transient one (a relation read during a database blip) included: the writes stand.
- **Signed out, only a random UUID counts** (`crypto.randomUUID()`), as another visitor may send `order-1` too. No
  answer is kept: a repeat gets 409 `base.error.alreadyDone`.
- **Only an HTTP call is deduplicated.** One whose handler returns a `Response` (whose headers, such as a session's
  `Set-Cookie`, cannot be replayed), a websocket call and an MCP call run every time.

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

