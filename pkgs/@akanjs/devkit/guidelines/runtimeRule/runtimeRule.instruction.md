# Runtime Rule — Serving, Processes, Dev Server, Logging, Image, Native Apps, Desktop Server, Assets, Build Pipeline

How an Akan app is built, what it serves, how many processes it runs, where its logs go, and what ends up in
its image. Everything here is declared in `akan.config.ts` or narrowed by an env at boot; none of it is reached
from domain code. `conventions` carries the invariants — this is the full contract behind them.

## Web Surfaces — Building And Serving Without SSR/CSR

An app serves three things: the API, the SSR/RSC web renderer, and the CSR bundle. The API is always
on; the other two are declared in `akan.config.ts` as **`web: true | false | { csr: boolean }`** and can be
narrowed again per deployment.

```ts
const config: AppConfig = { web: { csr: false } }; // web without the CSR bundle the native apps ship
const config: AppConfig = { web: false }; // api only
```

- **`web: { csr: false }`** drops the CSR build phase and the `/__csr` + `?csr=true` routes. The CSR bundle is
  what the native apps ship, so a web-only deployment never needs it — and an app that declares a `native` section
  is refused, because every native build copies `dist/apps/<app>/csr/<target>.html` into the target's web root,
  `dist/native/<app>/<target>/web`.
- **`akan build` writes the CSR bundle as `csr/<basePath>.html` plus script chunks under `csr/_akan/csr/`.** A
  route's chunk is read at its first visit, or ahead of it by `<Link prefetch>` / `router.prefetch`, and a locale's
  dictionary file when a page is first shown in it; deploy the folder whole. A web tab open over a deploy
  reloads for a chunk that is gone. A start resends the last one's GETs early, so a query must be repeatable.
- **`web: false`** is an API-only build: no base artifact, no pages or client bundles, no RSC worker
  entrypoint, and no `public/` in the image (the web router's catch-all is its only reader). Nothing under
  `page/` is served, including routes a lib contributed through `syncPageLibs`.
- **The build has no CSR-without-SSR option, by type.** The CSR bundle inlines the stylesheet the SSR base artifact
  compiles, so it would ship an unstyled app — the object form therefore carries only `csr`, and SSR goes off
  only through the whole-surface `false`.
- **At runtime, `AKAN_SSR` and `AKAN_CSR` narrow further and never widen** — `false` or `0` turns one off, and
  `AKAN_SSR=false` alone takes CSR with it; `AKAN_CSR=true` beside it keeps the CSR document on every page path,
  with no RSC worker. A surface the build left out cannot be switched back on, and the boot log names what the
  process ended up serving. The generated Dockerfile writes the build's own answer as the image default.
- **A build with no web artifact boots the API instead of crashing.** `WebRouter.create` returns `null` when
  `.akan/artifact/base-artifact.json` is absent — an api-only build, or a workspace with no `page/` at all.
- `akan start` ignores `web` and keeps the whole dev surface: the incremental builder is also the file watcher,
  so switching it off would take server-code HMR with it. It warns once when the config and the dev server
  disagree.
- The saving is mostly the RSC worker, which is a **separate process per web-serving replica**. Measured on
  `apps/akan` at boot plus one render: 350MB across 3 processes with SSR on, 120MB across 2 with
  `AKAN_SSR=false`, and the built image goes 86MB → 6.2MB when the artifacts are left out of it too.
- **The generated image installs `ca-certificates`, `tzdata` and its init, `tini`, and nothing else.** It used to carry the whole
  Chromium runtime, ffmpeg, `build-essential`, `python3` and `redis` in every app's image whether or not the app
  reached for any of them. An app that needs one declares it in `docker.preRuns` / `docker.postRuns`, which are
  emitted around the `bun install` — that is the migration for a `puppeteer` or `ffmpeg` app.

## Route Prefixes — Where The API Is Mounted

Signal endpoints hang off `/api` and the websocket upgrade off `/api/ws`. Both move, and both have to move in
three places at once: the route table the replica builds, the gateway's own upgrade check, and the `fetchClient`
in every browser tab. That last one is the constraint the design is built around.

```ts
// apps/<app>/main.ts — the deployment's answer
await new AkanApp({ prefix: "/backend", websocketPrefix: "/socket" }).start();
```

```ts
// apps/<app>/akan.config.ts — the build's answer, for the bundles a server never gets to correct
const config: AppConfig = { api: { prefix: "/backend", websocketPrefix: "/socket" } };
```

- **Three sources, narrowest first.** `globalThis.__AKAN_PREFIX__`, then `AKAN_API_PREFIX` / `AKAN_WS_PREFIX`,
  then `AKAN_PUBLIC_API_PREFIX` / `AKAN_PUBLIC_WS_PREFIX`, then `/api` and `/ws`. Read them through
  `getApiPrefix()` / `getWsPrefix()` from `akanjs/base`; never write either literal again.
- **`AKAN_API_PREFIX` is deliberately outside the `AKAN_PUBLIC_*` namespace.** Only that namespace is inlined
  into client bundles at build time, so a name inside it could never act as a runtime override — and only a name
  inside it can reach a prebuilt bundle at all. The two jobs need two names.
- **`new AkanApp({ prefix })` reaches the browser through the page, not through a prop.** `FetchClient` fixes its
  origin when the module graph initializes, before any component renders, so a React prop — a `System.Provider`
  value, anything out of `implicitRootLayout` — is always too late. The value rides the data block the SSR classic
  bootstrap script reads instead, the one thing guaranteed to run ahead of every module script, and is omitted when
  it matches what the bundle already assumes. `akan.config.ts` is what a native app bundle or a statically served CSR shell
  follows, because neither is rendered by a server that could tell it otherwise.
- **A prefix is a path segment.** A blank value or a bare `/` is refused: `/` would be mounted ahead of the SSR
  catch-all and swallow every page route. A prefix whose first segment is a declared basePath is refused at
  `init()` for the same reason in the other direction.
- **The prefix is fixed before `init()`.** `setPrefix` / `setWebsocketPrefix` throw once the server has started,
  because `init()` is where the route table and the devtools routes are built.
- `robots.txt`, the locale redirect's API bypass and the OpenAPI `servers` URL all derive from it, and so does the
  address of a file stored on local disk from then on. Rows are **not** rewritten: `libs/util` still finds a file
  under `/api/localFile/getBlob`, but not one under another former prefix.

## The Process Model — Gateway And Solo

A container runs one process per replica, a gateway in front of them when there is more than one, and one RSC
worker per web-serving replica.

- **One traffic replica runs in the container's only process.** `AKAN_REPLICA=0,0,1` — the default, and what
  every environment in `infra/app/values` sets — means there is nothing to balance and nothing to fan pubsub out
  to, so `AkanApp` starts that replica in-process rather than spawning it. Measured on `apps/akan`: 28MB less RSS
  and twice the requests per second, because every request used to cross a unix-socket proxy hop. Declare two or
  more and the gateway is back, spawning and proxying them.
- **`AKAN_SOLO=false` forces the gateway** for a single replica. Like `AKAN_SSR`, the env only narrows — it
  cannot fold a real gateway's replicas into one process. Passing `replica` to `new AkanApp(...)` also keeps the
  gateway: code that states a topology is asking for the thing that serves it.
- **`akan start` always runs the gateway**, whatever the replica count. It is also the dev host's builder relay,
  its crash page, and what holds the port across a child restart.
- **A batch-only replica (`0,1,0`) keeps the gateway too**, because a batch server never listens and the gateway
  is then the only thing bound to answer `/_akan/app/health`.
- **The RSC worker is never folded in.** It runs under `--conditions react-server`, which resolves the same
  module graph differently, so it cannot share a process with the server that renders client components.
- **A solo process answers `/_akan/app/health`, `/_akan/app/metrics` and `/_akan/bench/ping` itself**, in the
  gateway's own shape — a `children` array with one entry — so a probe reads one contract either way. It owns the
  rotating log file the gateway would otherwise write, in the same `runtime/logs` directory.
- **Health detail and metrics answer only `Authorization: Bearer $AKAN_STATUS_TOKEN`** (or the log stream token)
  outside the local dev runtime — `AKAN_PUBLIC_ENV` and the operation mode both `local`, under `akan start` or a
  `NODE_ENV` other than `production`, so a built server stays closed: without it `/_akan/app/health` is `{ status }`
  alone (still 200) and `/_akan/app/metrics` is 401. An address that sends 10 wrong bearers in a minute is refused
  the right one too until the minute passes. A probe that reads only the status code needs nothing; give a scraper or
  monitor `AKAN_STATUS_TOKEN` (32 characters or more, or it warns), which reads nothing else.
- **`/_akan/app/metrics` answers a Prometheus scrape as text**, behind the same token: `Accept:
  application/openmetrics-text` gets OpenMetrics 1.0 and `text/plain` the 0.0.4 text, while `*/*`,
  `application/json` or no Accept keeps the JSON, whose `metricFamilies` carries the same series. Every endpoint and
  page call is counted and timed with tracing off — `akan_endpoint_requests_total{endpoint, status_class}`,
  `akan_page_requests_total{route, status_class}` and their `_duration_seconds` histograms (12 buckets, 1 ms to
  10 s) — labelled `<type>:<key>` or the route id and the process `role`, never a URL, user or query; a path no
  route matches is `unmatched`, and a label past 2,000 values is `other`. `outsideCall(name, fn)` counts a call to
  another service: `akan_outside_calls_total{service, outcome}`. Behind a gateway each replica reports its
  own and the gateway adds them, as fresh as `AKAN_MEMORY_LOG_INTERVAL_MS`. A new series is one line,
  `metricRegistry.counter|gauge|histogram(name, help, labels)` from `server/metrics/metricRegistry`, in the server
  or in its RSC worker, whose series reach the same scrape as fresh as that interval and survive a worker restart. The
  `infra/app` chart adds the `prometheus.io/*` scrape annotations with `<branch>.metrics.scrape: true` and reads the
  token from the Secret `<branch>.metrics.tokenSecret` names, and refuses to render `scrape` without it;
  `infra/monitoring` holds a Grafana dashboard and the alert rules.
- **Each SQL statement is timed once, where its driver sends it**; the `db:` spans, the `akan_db_statement*` series
  (labels `model`, `op`; the SQLite write-turn or Postgres pool wait apart) and the slow log read that
  point. A fingerprint hashes the text with literals `?` and lists collapsed; the text sent never changes.
  `/_akan/app/statements` (metrics token) ranks statements by total time and p95 with their senders.
  `AKAN_LOG_SLOW_STATEMENT_MS` (200, `off`) logs one `SlowStatement` warn per fingerprint a minute. A local dev run
  and signal tests (one summary at close) warn (`QueryPlan`) of an unindexed filter, full scan or temp sort;
  `AKAN_QUERY_PLAN_IGNORE` silences a fingerprint.
  `akan_room_replay_bytes` and `akan_pubsub_buffered_messages` gauge the reconnect replay and the Redis buffer;
  `akan_live_rooms` gauges the live-query rooms a process holds (summed per process behind a gateway, not distinct).
- **Nothing supervises a solo process but the orchestrator**, since the gateway's crash-restart-with-backoff went
  with it. `infra/app/templates/app.yaml` carries the liveness, readiness and startup probes that replace it.
- **`PORT` is the whole tree's port, and a server-side self-call follows it.** `AkanApp` resolves it once
  (`new AkanApp({ port })`, else `PORT`, else 8282) and publishes it to the replica it runs in-process and to
  every child it spawns — a federation child listens on a unix socket, but the loopback fetches its SSR and RSC
  worker make still come back through the gateway. `getEnv().serverPort` reads it whenever the origin resolved to
  `localhost`, so a container run with `PORT=80` calls itself on 80. Override the origin only when it is genuinely
  not this process: `AKAN_PUBLIC_SERVER_PORT` outranks `PORT`, and a `SERVER_HOST` naming another host is not a
  self-call and keeps its explicit port.
- **`main.ts` imports `AkanApp` from `akanjs/server/akanApp`, not the barrel.** The barrel re-exports
  `AkanServer`, whose graph the gateway never runs; through it the process evaluated 35MB of SSR renderer and
  SQLite driver to spawn children and relay bytes. Keep entrypoint imports at the leaf.

## The Dev Server And Local Runs — `akan start`

- After changing application source code, test the app with `bun run akan start <appName>`; test production build
  generation with `bun run akan build <appName>`.
- **`akan start` takes several apps** — `akan start a,b`, `akan start a b`, `akan start all`, or no argument at
  all for a checkbox that remembers the last pick.
- **An app's dev port is 8282 plus its place in the sorted app list**, so a new app folder can move it.
  `AKAN_DEV_PORT`, else `PORT`, pins it, and several apps started together count upward from the pinned port.
  An app runs once per checkout: a second start ends with exit 4 and the URL, which `akan preview` and `--kill` use.
- **It opens a full-screen view by default, at any app count.** A rail of apps with the processes inside each
  one — `host` for the dev host, gateway and RSC worker, plus a row per replica the gateway forwards — and the
  selected one's log beside it. `Tab` walks every row and `1`-`9` jump to that app (the rail shows each app's
  digit), `↑↓` scroll (shift for a page, `G` back to following), `/` greps, `e` shows stderr only, `c` clears,
  `y` copies, `Y` copies the log path, `o` opens the browser, `r` restarts that app, `q` quits. Under `--share`,
  `s` copies the public URL — the selected app's, or every app's from the merged row — and the header carries it
  ahead of the local one, because the line `--share` printed before the view took the terminal is gone by its
  first repaint. **`--plain` prints prefixed interleaved lines instead**, and a pipe, a redirect or an unsized
  terminal downgrades to that on its own.
- **A supervised session writes `local/apps/<app>/runtime/dev.log`, and that path is how a log gets handed over.**
  Ink repaints one frame in place, so the full-screen view leaves a bordered screenshot in the scrollback and takes
  the rest of the session with it — a drag-selection is cleared by the next repaint, and what survives carries
  borders and lines truncated to the pane. The file is the same output with no ANSI, nothing truncated, and every
  process of the app in arrival order, including the dev host's own build output, which reaches no other file. The
  previous session is kept beside it as `dev.prev.log`. Hand somebody — or an agent — the path rather than a paste:
  it costs one line instead of a transcript, and it can be re-read after a fix. In the view, `y` copies the lines
  the filters have already narrowed and `Y` copies the path.
- **How many apps boot at once is the machine's answer, not a constant.** A cold boot is an app's RSS peak (~1.8GB
  per app, most of it the build worker — the base build, then the SSR registry's), so the default wave is what
  memory and cores allow — half the memory budget divided by that peak, and one app per four cores — which boots a
  laptop's apps together and still staggers them inside a small container. The session says which in one line.
  The next wave starts once an app serves and its boot builds have settled, or 30 seconds after it serves, while
  the app shows as ready — and `--open` opens it — as soon as it serves. `--concurrency <n>` overrides the wave
  size, and `AKAN_MEMORY_LIMIT` lowers the budget it derives from.
- **`--kill` frees the dev ports first** — it resolves each port's listener, walks up to the top of that akan dev
  tree and signals it, so another checkout's server or a stale orphan on the same port is reclaimed. A holder that
  is not recognisably an akan process is reported and left alone.
- **A dev server watches its own app directory and the libs it actually depends on**, transitively, resolved once
  at boot from the synced manifests — so a save under a lib the app never imports rebuilds and reloads nothing,
  and neither does a save in a sibling app. An import that makes a new lib a dependency needs a fresh
  `akan start`, because it needs a `sync` first anyway. Before the first `sync` the manifests do not exist yet and
  the whole `libs/` container is watched, which is the safe direction.
- **A built artifact runs from the generated app directory, without Docker.** `akan build`
  writes `akan.env.json` beside `main.js` with the values the Dockerfile's `ENV` lines set, and `main.js` takes
  each one the process was not started with, so a variable you set (or the image's `ENV`) wins. Start it from that
  directory: the runtime reads its artifacts and writes `runtime/` and SQLite files relative to the cwd. The secrets
  of its server env are not in it (see "Server Env Secrets" below): give them in the env, or it warns and runs
  without them.

  ```bash
  cd dist/apps/<appName> && PORT=3100 bun main.js
  cd dist/apps/<appName> && bun --env-file=/path/outside/dist/<appName>.env main.js
  ```

- **A server a test boots in-process takes `start({ listen: false, schedules: false })`** to run no internal
  (init, interval, cron, queue worker); `listen: false` alone still runs them, as a batch replica does. A server
  process a test spawns from source resolves the workspace from its cwd and gets the root `.env` from Bun, so
  spawn it inside the repo with `bun --no-env-file`, or spawn the built `dist/apps/<app>` output, which needs
  neither.

## Logging — Records, Request Context And Live Tail

Every `Logger` call builds a `LogRecord` before any text exists: `at`, `level`, OTel `sev`, `name`, `message`,
`pid`, `replicaIdx`, `role` (`gateway` / `all` / `batch` / `rsc-worker`) and — inside a call — `traceId`,
`endpoint` (`mutation:signScContract`, `internal:cleanupJob`, `page:/org/[orgId]`) and `origin` (`http`,
`websocket`, `mcp`, `internal`, `page`). The console line is rendered from the record and is byte-identical to
what it was; a sink reads `entry.record` and renders only if it touches `entry.message`.

The level ladder is `trace verbose debug info warn error`. `log` was a seventh tier *below* `info` that
`AKAN_PUBLIC_LOG_LEVEL=info` silently dropped; `Logger` has no `.log()` now, and `no-deprecated-log-level`
refuses a call to it — write `.info()`. `AKAN_PUBLIC_LOG_LEVEL` takes one of the six names; any other value is `info`.

- **Request context is on by default, production included.** `SignalContext.try` / `SignalContext.run` own the
  `AsyncLocalStorage` scope for the whole call, including the 500 log, so every line of one request shares a
  `traceId`. Internal triggers get `internal:<key>`, the RSC worker gets `page:<route>`, MCP calls are the
  endpoint's own type with `origin: "mcp"`. `AKAN_LOG_CONTEXT=0` is the escape hatch; `AKAN_TRACE=1` is a
  different switch that adds span and query aggregation. Measured cost: ~25ns per call.
- **One id per request, across processes.** The `traceId` is 32 hex digits (a W3C trace id), written on the response
  as `x-request-id` and in a failed call's body as `traceId`. The server always mints it: an inbound `traceparent`,
  or else an `x-request-id` that is a UUID or 32 hex digits, is kept as `link` on every record of the request, and
  `akan logs --trace` matches `link` too and takes the id as the caller sent it. Only the gateway's unix-socket hop
  to its replica carries an id over. `AKAN_TRACE_ADOPT=trusted-proxies` lets a peer `AKAN_TRUSTED_PROXIES` names
  (an address, a CIDR, or `private`; never the unset default, `*`, or loopback unlisted) choose the id, which is
  safe only when that proxy overwrites or strips both headers. The replica hands its id to the RSC worker in the
  render message, a server-side `fetch` sends `traceparent` to the app's own server and to a `clone({ origin })`,
  every websocket frame is a span under its handshake's id, and a queued job is a trace of its own that links the
  enqueuing one.
- **Errors to a tracker go through `option.setErrorReporter(fn)`**, never a `Logger` sink parsing lines. It gets each
  server 5xx (never a 4xx), each failed run of an internal (`endpoint` is `internal:<key>`), render error, uncaught
  exception and unhandled rejection as a real `Error`, once, after the response, with `{ source, traceId, endpoint,
  routeId, accountId, digest }`, in the solo server or the replica (a worker's render error is carried to it; the
  gateway reports none). Reports of one request share `traceId`. A
  process hands it at most 600 errors a minute, 10 of them process errors, and 3 render errors a request, so `await`
  what the reporter sends: an unawaited send that fails returns as an unhandled rejection. `option.setClientReport({
  sampleRate })`, off unless set, adds what pages hit in the browser as a `BrowserError` through
  `/_akan/client-report`, five different ones a page each half hour. A report is taken only with a signed id, good for
  30 to 60 minutes, which the page's `Server-Timing` gives, and one with an older id is answered with the next. Its text
  is cleaned of query strings, email addresses and credentials. A native app's bundled page, from another origin, gets
  its id by a `GET` from a shell origin (`app://localhost`, `https://app.localhost`), counted per address and sampled
  like a page view, and its reports carry `shell`; kind `crash` is an earlier run that ended badly. With more than one
  gateway or pod, set `AKAN_CLIENT_REPORT_KEY` (a secret, 32+ characters, the same on each) so each takes the others' ids.
- **Not everything carries context, by design.** The primitive query fast path (an unauthenticated GET of a
  primitive with no args, guards or middlewares) skips it; the schedule adaptor's own `started/finished/error`
  lines wrap the traced handler from outside; gateway lines written outside a request have none. `akan logs
  --endpoint` says so.
- **`Logger.addSink(sink, { minLevel })` — give a sink its floor.** A sink with none follows `AKAN_LOG_FILE_LEVEL`
  (default `trace`), which is why a registered sink used to make every `verbose` call render (1,294ns against an
  11ns reject). The IPC forwarder and any sink that never reads the text pass a floor and cost a record literal.
- **The hub lives with whoever owns the surface**: the gateway when there is one, the replica itself under solo
  (`AKAN_REPLICA=0,0,1`), the same rule as the rotating log file and `/_akan/app/*`. It keeps a ring
  (`AKAN_LOG_BUFFER` records / `AKAN_LOG_BUFFER_MB`, default 2000 / 4), suppresses a line repeating more than 20
  times a second into one counted line there, in live tails and in the log file (never a request line; the ndjson
  stdout gets every record), and serves `<runtimeDir>/akan-control.sock` (`0600`, NDJSON). A child
  forwards records only while a subscriber wants that level (`log.level` IPC), so an unwatched process sends
  nothing; `AKAN_LOG_STREAM=1` keeps it on. The RSC worker forwards to its replica the same way.
- **`akan logs <app>`** is the client: `--level --grep --endpoint --trace --child --role --origin --since`
  AND together, comma lists OR, `*` is the only glob; `--replay N` first, `--follow false` for history only,
  `--json` for NDJSON, `--runtime-dir` for a built app. Inside `akan console`, `.tail level=warn grep=payment`,
  `.tail off`, `.trace <id>` — the console is its own `listen: false` process, so these attach to the running
  server's socket rather than reading their own logs.
- **The generated Dockerfile sets `AKAN_LOG_TO_FILE=0`.** A container's writable layer is ephemeral and nothing
  collects a file from it; stdout is the collection path. A deployment that wants the files back sets
  `AKAN_LOG_TO_FILE=1`; they are created 0600, so a collector running as another user needs `AKAN_LOG_FILE_MODE`
  (octal, e.g. `640`), and a file already there keeps its mode.
- **`AKAN_LOG_FORMAT=ndjson` makes the container's stdout one JSON record per line, and the hub owner (gateway or
  solo replica) its only writer** — every other server process turns its console off and forwards from
  `AKAN_LOG_STDOUT_LEVEL` (default: the console level); a child's or the RSC worker's crash stack is wrapped as a
  `raw=true` record instead of breaking the stream. Text stays the default; turn it on in the deployment.
- **`AKAN_LOG_STREAM_TOKEN` mounts `/_akan/app/logs`** (SSE, `Last-Event-ID` resume, explicit `gap` events;
  a client that stops reading holds at most 4 MiB of live records beyond a resume's replay, hears `{type:"dropped",count}` when it reads again, and is cut off
  past 10,000 dropped records);
  unset, the route does not exist. The same bearer also unlocks the health detail and metrics.
- **`AKAN_LOG_CANONICAL=1|slow`** writes one `ok|error <endpoint> ms= status=` line per call, at `info`, `warn` under
  500, or `error` with `type` and `stack` for a 5xx (then the only 5xx record); **`AKAN_LOG_FLIGHT=1`**
  keeps each call's last 64 sub-level records and promotes them (`flight=true`) only when it failed or ran past
  `AKAN_LOG_FLIGHT_MS`; an `x-akan-debug` header lowers one request to `trace`, records its spans and answers with
  `Server-Timing` — under the local dev runtime, or with the `AKAN_LOG_DEBUG_HEADER` secret. A local runtime sends
  `Server-Timing` on every signal response. Spans carry ids, parents and start offsets; under `AKAN_TRACE=1` each
  SQL statement sent is a `db:<model>.<op>` span, never its text or values.
- **`OTEL_EXPORTER_OTLP_ENDPOINT` (or `…_TRACES_ENDPOINT` / `…_LOGS_ENDPOINT`) turns on OTLP/HTTP JSON export**;
  with none set nothing is created. Each process sends its own spans and log records with `akan.process.role`, the
  RSC worker included, batched in a bounded queue that drops its oldest and never blocks or throws into a request.
  `OTEL_TRACES_SAMPLER` (`always_on`, `always_off`, `traceidratio` and their `parentbased_` forms, default
  `parentbased_always_on`; any other value exports no spans) decides at the first TCP hop, and the sampled flag of
  `traceparent` carries it to the replica and the worker. Logs go only with `OTEL_LOGS_EXPORTER=otlp` or
  `…_LOGS_ENDPOINT`, never from the generic endpoint alone, their message text as written; only secret-named attrs are
  redacted. Stage spans wait for `AKAN_TRACE=1`. `OTEL_EXPORTER_OTLP_HEADERS` values are credentials, never
  logged; `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES` and `OTEL_SDK_DISABLED` work as in the OTel spec. It is
  separate from `AKAN_TRACE` and `x-akan-debug`: neither changes what is sampled.
- **Every dev route is listed once, in `akanjs/server/routing/devSurfaces`** — devtools, Studio, `/_akan/hmr`,
  the ssr-dev and csr-dev module registries, `/__rsc/manifest` — and is mounted through `DevRoutes.mount`, which
  refuses a path the list lacks. Each answers only localhost, an IP address, the app's own hosts and
  `AKAN_ALLOWED_HOSTS` names, even on a server that answers every Host; `--share` serves only the two module
  registries. Devtools opens in the local dev runtime; elsewhere `AKAN_DEVTOOLS=true` opens it only with
  `AKAN_LOG_DEBUG_HEADER` set to at least 32 characters, to `x-akan-debug: <secret>` or a browser that posted the
  secret to the form it is shown (a 15-minute cookie); without one that long it stays closed and the log says why.
- **Structured values go in `LogRecord.attrs` via `Logger.emit(...)`**; a key naming a secret is `[redacted]`
  before the record exists.
- **Never log per delivered record in anything that delivers records.** The control socket and the hub do not,
  and a subscriber asking for everything is the test.

## The Generated Image — `docker` In `akan.config.ts`

**`docker` is `string | { image, preRuns, installRuns, postRuns, command, crossBuild, baseSetup, env, libs, variants }`** — a whole
Dockerfile, or the parts Akan assembles one from. There is no `content` field; the string *is* the content.

```ts
const config: AppConfig = {
  docker: { preRuns: ["apt-get update && apt-get install -y --no-install-recommends ffmpeg"] },
};
const config: AppConfig = { docker: "FROM oven/bun:1.5.0-slim\n…" }; // verbatim, nothing merged in
```

- `image` and each run entry take `string | { amd64?, arm64? }`; the object form compiles to a
  `RUN if [ "$TARGETARCH" = "<arch>" ]` guard, so a multi-arch build runs it on one leg only. `preRuns` land
  before `bun install --production` (where a native dependency's build tools have to be), `postRuns` after it
  and before the app files are copied. An `image` object picks each leg's base by `TARGETARCH`.
- **`installRuns` are chained onto `bun install` in one `RUN`**, each in its own subshell, so what a step deletes
  from `node_modules` is in no layer: prune a package that ships every platform's binary there. An `rm` in
  `postRuns` is a later layer.
- **`crossBuild: true` installs on the build machine for the target** (`buildx --platform linux/arm64` on amd64,
  where Bun under QEMU crashes): a `FROM --platform=$BUILDPLATFORM` stage runs `bun install --os linux --cpu
  <target>` and `installRuns`, and the target's stage copies its `/workspace` and runs `apt-get`, `preRuns` and
  `postRuns` under emulation, so a `bun` command in those crashes the same way. A dependency's lifecycle script
  then runs on the build machine's CPU, where `preRuns` never ran, so one that downloads or compiles a native
  binary gets the build machine's. It needs BuildKit (an `image` object does too), and a string `image` published
  for the build machine.
- **`i18n.timeZone: "Asia/Seoul"` is the one clock of an app for one country**: the server's `TZ` (over the host's), so
  `cron` and backup hours move with it, and what `dayjs`, `<Time>` and the date fields read in every browser. Unset, a
  page keeps the visitor's clock and the server its own, Asia/Seoul in the image, so `dayjs(at).format()` in a client
  component is a hydration error. For places in several zones, `<Time>`, `RecentTime`, `Field.Date` and `DatePicker`
  take a `timeZone`. A browser's `new Date()` and `Intl` stay the visitor's either way.
- **`baseSetup: false` leaves the base step (`apt-get`, the time zone) to `image`**, for a builder with no layer
  cache: build that image from `DOCKER_BASE_RUNS` (`@akanjs/devkit/akanConfig`) and tag it by them. `image` is then
  required, for every architecture.
- **`env` sets the image's defaults; `variants` writes a second image.** `env: { EDGE_MODE: "camera" }` is laid
  over the build's `ENV` lines (`AKAN_PUBLIC_OPERATION_MODE` too): tracked and readable, so never a secret, and not
  given to `bun main.js` on a host. `variants: { edge: { … } }` writes `Dockerfile.edge` (`docker build -f`): the
  app's `docker` with each field it names replaced whole (`preRuns: []` drops the app's steps) and its `env` laid
  over the app's by key; lib steps reach every variant. Split an image by purpose (a device, a control plane) this way, not by `{ amd64 }`.
  A variant's `profile: "edge"` has the one build carry `env/env.server.<env>.edge.ts` too and sets that image's
  `AKAN_ENV_PROFILE=edge`, which starts the server on it.
- **`akan build` writes a `.dockerignore`**: `sqlite`, `local`, `runtime`, `data`, `.akan/artifact/image-cache` and
  `node_modules`, so the database a build run by hand wrote beside `main.js` stays out of `COPY . .`.
- **The server runs as `USER 1000:1000`, oven/bun's `bun` user, and owns only the directories it writes.** The
  build steps (`apt-get`, `preRuns`, `bun install`, `postRuns`) run as root and the app files stay root's, so
  `main.js`, `server.js`, `public/` and `node_modules` are read-only to the server. After the copy, uid 1000 gets
  `/workspace/sqlite`, `/workspace/local`, `/workspace/runtime` (the control socket), `/workspace/data` and
  `/workspace/.akan/artifact/image-cache`; `/tmp` and `/home/bun` are writable too. A directory a `postRuns` step
  makes for the server to write needs `chown 1000:1000`. An empty named volume takes the owner of the directory it
  mounts over; one a root image already wrote is owned by root, so the server stops at boot with
  `directoryNotWritable`, naming the directory and the `chown -R 1000:1000` that fixes it.
- **The server starts under an init**: the entrypoint is `tini -s --` and `command` is what it runs, so `bun` is
  not PID 1. A process whose parent dies first (the `ffmpeg` of a killed `sh -c '… | ffmpeg'`) is handed to PID 1,
  and Bun never waits for a child it did not start: each one stayed `<defunct>` for the container's life. tini reaps
  them, passes every signal on to the server and exits with its code, and `-s` keeps that true under
  `docker run --init` or a shared process namespace. `docker run <image> bun main.js ops …` runs under it as well.
  A Dockerfile written whole brings its own init.
- **It lifts Bun's cap of 256 fetches at a time** (`BUN_CONFIG_MAX_HTTP_REQUESTS`, read at start only; `bun main.js`
  restarts itself with it, on Windows set it). A gateway takes half as many requests as the memory has MiB, 4096 at
  most (`AKAN_MAX_OPEN_REQUESTS`, `…_PER_IP`), then answers 503 or 429 (`akan_gateway_failures_total{reason}`). Of
  answers over 256 KB fewer go out at a time; others wait.
- **A device node needs its group beside `--device`.** The server is uid 1000 with no other group, and a node such
  as `/dev/video0` is `root:video 660` on the host: `docker run --device /dev/video0 --group-add "$(stat -c %g
  /dev/video0)"`, the host's numeric gid, since the number behind `video` or `render` differs between systems. In a
  pod it is `securityContext.supplementalGroups`.
- **The base image is pinned by digest**, `oven/bun:<bun>-slim@sha256:…`, the multi-arch index's, so amd64 and
  arm64 build from the same release; a test holds the tag to the Bun version the workspace's `package.json` pins.
- **The image installs the versions the workspace locked.** `akan build` writes a `bun.lock` beside the image's
  `package.json`, cut down from the workspace's to what the server needs, and the image installs it
  `--frozen-lockfile`. A workspace without a root `bun.lock` gets a warning and an unlocked install; a Dockerfile
  written whole copies `bun.lock` itself.
- **A lib declares the steps its own runtime needs**, and the apps inherit them:
  `libs/<lib>/akan.config.ts` takes `docker: { preRuns, installRuns, postRuns }` and nothing else — the base image,
  the command, `crossBuild`, `baseSetup`, `env` and `variants` belong to the app. Lib steps are emitted before the app's own, and an identical step declared twice
  becomes one layer.
- **The string form takes no contributions.** A Dockerfile handed over whole is used exactly as written, so a
  lib's `preRuns` are dropped rather than spliced into a file Akan does not own. An app that needs both writes
  the parts instead.
- **Every lib's `externalLibs`, `trustedDependencies` and steps reach every app's image**, used or not.
  `docker: { libs: "used" }` leaves out a lib the app does not use, for the variants too, unless a bundle imports a
  package only that lib declares. Nothing sees a program the app spawns: grep for `Bun.spawn` and `Bun.$` first.
- `AkanAppConfig.docker` is the resolved declaration; `AkanAppConfig.dockerfile` is the text `akan build` writes
  to `dist/apps/<app>/Dockerfile`.
- **A tool editing that file goes by its markers**, not its instructions: `# akan:dockerfile <n>` on top (`<n>`
  rises when the sections change), then `# akan:<section>` before each of `install-stage`, `base`, `pre-runs`,
  `install`, `post-runs`, `app` that holds a step. `dockerfileLayoutOf` in `@akanjs/devkit/akanConfig` reads them.

## An Image On A Device — A LAN Host With No Domain

A board reached by IP on a private network runs the image a cloud deployment does: built for a real environment,
told it is an edge, with its data on volumes.

```sh
AKAN_PUBLIC_REPO_NAME=<repo> AKAN_PUBLIC_SERVE_DOMAIN=<site>.internal akan build <app> --env main
docker build -t <app> dist/apps/<app>   # on the device, or with --platform linux/arm64 where it is built
docker run -d --restart unless-stopped -p 80:8282 --env-file /etc/<app>.env \
  -e AKAN_PUBLIC_OPERATION_MODE=edge -v <app>-sqlite:/workspace/sqlite -v <app>-local:/workspace/local <app>
```

- **Build for the environment, not `local`.** A `local` build's Dockerfile stops without
  `--build-arg AKAN_ALLOW_LOCAL_IMAGE=1`, because that server runs without endpoint rate limits and on local
  defaults; `AKAN_RATE_LIMIT=on` restores the budgets in an image built that way anyway. `--env main` bundles
  `env/env.server.main.ts`.
- **The serve domain is a name, not a host the device must answer.** A build for any environment but `local` stops
  until `AKAN_PUBLIC_REPO_NAME` and `AKAN_PUBLIC_SERVE_DOMAIN` are set, in the workspace `.env` or the shell. The
  domain only forms `<app>-<env>.<serveDomain>`: the host a CSR bundle (a native app, a `?csr=true` page) calls
  over HTTPS. A server-rendered page calls the origin it was loaded from, so a browser on `http://192.168.0.20`
  never resolves it, and a deployed server answers every `Host`. With no domain, give it one nothing resolves
  (`<site>.internal`); a native app that must reach the device names it in its target's `serverUrl`.
- **`AKAN_PUBLIC_OPERATION_MODE=edge`** replaces the image's `cloud`: `/mcp` stays off unless `AKAN_MCP=true`, and a
  module that lists `operationMode: ["edge"]` mounts. `akan build --profile edge` also bundles
  `env/env.server.main.edge.ts`, which may hold no secret, in place of `env/env.server.main.ts`.
- **Database mode `single` needs no Redis and no setting** when it is the only mode declared; with several,
  `-e AKAN_DATABASE_MODE=single`.
- **Secrets come from the env file**, kept outside the image: whatever `akan secret-env <app> --env main` lists,
  and `JWT_SECRET` for an app on `libs/util`, whose boot stops with `jwtSecretRequired` outside operation mode
  `local`. A `docker.variants` image shares the build's bundle, so it asks for the same names, unless it names a
  `profile`: started on `AKAN_ENV_PROFILE`, the server reads none of them.
- **Two directories hold the data**: `/workspace/sqlite` (the database, the cache and queue files, snapshots) and
  `/workspace/local` (uploads). `/workspace/data` is writable for the app's own files. A named volume takes uid
  1000 from the image; a host directory bound in needs `chown 1000:1000`.
- **Plain HTTP keeps no browser session.** Outside operation mode `local` the session cookie is `Secure` and named
  `__Host-…`, which a browser accepts over HTTPS only: an app people sign in to from a browser needs TLS in front
  of the device.
- A camera or an accelerator is a device node: `--device` with its group, as the image section says.

## Server Env Secrets — Read From The Process Env

`akan build <app>` puts no secret value of the server env into the server it builds. The env file stays the one
place a developer writes them; the build turns each into a read of an environment variable the deployment sets.

- **What is a secret.** A string under a secret-named key at any depth below it, unless blank, or a URL carrying a
  password or a secret-named query parameter. The names are the ones the logger masks: `password`, `pass`, `pwd`,
  `token`, `jwt`, `secret`, `cookie`, `authorization`, `apiKey`, `aesKey`, `privateKey`, `accessKey`, `authKey`,
  `hashKey`, a signing, encryption, master or session key, `webhook`, `credential`, a `dsn`, a connection string,
  `iapVerify`, `serviceAccount`, `cred(s)`. Numbers, booleans and `null` never are. The rule over-matches
  (`cookieDomain`, `tokenTtl` as a string), which only means the deployment sets that value too; it misses a key such
  as `stripeKey` or `salt`, which stays in the build unless the env file reads `process.env.<NAME>` itself.
- **Its variable** is its key path, each key in upper snake case and joined with `__`:
  `security.sso.google.clientSecret` is `SECURITY__SSO__GOOGLE__CLIENT_SECRET`, `iapVerify.google.private_key` is
  `IAP_VERIFY__GOOGLE__PRIVATE_KEY`. Four keep the names the framework already reads ahead of the env file:
  `security.jwtSecret` is `JWT_SECRET`, `database.postgres.url` is `POSTGRES_URL` (`POSTGRES_URI` satisfies it),
  `database.postgres.password` is `POSTGRES_PASSWORD`, `database.postgres.insightUrl` is `POSTGRES_INSIGHT_URL`.
  An array holding a secret moves whole into one variable holding JSON (`discord.tokens` is `DISCORD__TOKENS`,
  `["a","b"]`). An object is never one variable: each secret string in it is its own. A multi-line value (a PEM key)
  is carried with its real line breaks.
- **What the build rewrites** is source text: a string literal that is the value of a key in the object
  `export const env` holds, in the app's `env.server.<env>.ts`, in `env.server.ts` itself where a pipeline copies an
  env file over it, and in each lib's `env.server.<name>.ts`. In `process.env.MY_URL ?? "literal"` only the literal
  becomes the read, so the developer's own variable comes first, and set, it stands in for the read one at boot. Two
  keys that map to one name (`apiKey` and `api_key`), and a name the platform or akan owns (`PATH`, `HOME`,
  `HOSTNAME`, `PORT`, `USER`, `PWD`, `TZ`, `NODE_ENV`, `AKAN_*`, `BUN_*`), stop the build before it starts.
- **What stops a build.** Before any phase the build loads the env file with each literal marked, to list the
  variables and to see what it cannot move. A secret-named key whose value is computed, imported or spread from
  another file stops it there, whatever the value's length or shape, naming the app, the env file and the keys:
  write the string at the key, or `process.env.<NAME>`. A key the env file reads from `process.env` itself is the
  developer's own: it is not moved, never stops the build, and the bundle holds the read and no value, set in the
  build's shell or not. After the bundles are written the build looks in `dist/apps/<app>` for each secret string it
  left out, eight characters or longer: a long mixed one found there stops the build, naming its key, its variable
  and a plain key of the env that holds it too; a short or plain one (a password equal to a database's name) is a
  warning by the same names, as is a shorter string a plain key holds as well. No message prints a value.
- **How the env file is loaded.** In a process with `PATH`, `HOME` and `AKAN_PUBLIC_ENV` alone, so the list is the
  same from any shell and `process.env.X ?? fallback` reads as the fallback the bundle carries. A file that cannot
  load so (`process.env.HOSTS!.split(",")`) is loaded again with the build shell's variables, where a value a
  variable gave counts as the developer's read. One that loads neither way stops the build with the error's class
  and its file and line, never its message, which could quote a value; loading has a 60 second limit, and a file
  that leaves a timer or a server open still ends when its answer is in.
- **What the image carries** is the list: `AKAN_ENV_NAMES` in `akan.env.json` and the Dockerfile, names with
  `:json` or `:multiline` after an array or a multi-line value and `|MY_URL` after one the developer's own variable
  comes ahead of, never a value. The build prints the names.
- **At boot**, in `AkanApp.start` before the server is loaded, a replica is spawned or a port is opened, the list is
  compared with the process env. A variable not set, or set empty, stops the server (`secretEnvMissing`), naming each
  and `akan secret-env <app> --env <env>`. A `:json` variable that does not parse as an array is refused
  (`secretEnvInvalid`). A `:multiline` variable holding a backslash and an n
  in place of its line breaks is warned about by name. No message carries a value. `bun console.js` and
  `bun main.js ops …` do not check.
- **A refused start** (these, a wrong database mode, a failed start check, an env file that throws) is one line with no
  stack and exit 1, a gateway's too.
- **`akan secret-env <app> [--env <env>]`** lists each variable with its kind, whether the shell sets it, and its key
  in the env file. `--out <file>` writes the values the env file evaluates to: `--format k8s` (the default) a
  `kind: Secret` with base64 `data`, named by `--name` (default `<app>-env`); `--format dotenv` `NAME=value` lines
  quoted so that Bun's loader reads each back unchanged. The file is created readable by its user alone. A path
  under `dist/`, a path git would track and an existing file (without `--force`) are refused. The file holds the
  secrets: apply or import it, then delete it.
- **Giving the server its variables.** Kubernetes: apply the Secret and name it in the container's `envFrom`; a
  Secret that is missing stops the container before boot. Docker: `-e NAME=value`; `docker run --env-file` takes
  each line as written, so of the dotenv file it reads the unquoted values and no quoted or multi-line one.
  A host: `bun --env-file=<file> main.js`, with the file outside `dist/apps/<app>`, which an image copies whole.
  Every replica and the RSC worker inherit the gateway's env, so a changed Secret reaches a pod only when it
  restarts.
- **Read as written, as before:** `akan start` and `akan test` (the env file is imported from source), a
  `--profile` build (its profile file may hold no secret at all), and the server a desktop or mobile build carries.
- **Not covered:** a key file an env value names by path (`security.sso.apple.keyFilePath` under `private/`) ships
  with `private/`; mount it instead. Images built before 3.3.0 still hold the values: rotate the secrets once the
  new images are live.

## Worker Processes — `workers` In `akan.config.ts`

Code the server must not load into its own process — a native addon that can crash or block it, a model runtime, a
long CPU job — is a worker: an entry file an `akan.config.ts` names, built apart from the server and run as a
process of its own.

```ts
const config: AppConfig = { workers: { vision: "srvkit/vision.worker.ts" } }; // apps/<app>/akan.config.ts
```

```ts
import { AppWorker } from "akanjs/server"; // an adapter under srvkit/

const worker = AppWorker.spawn<VisionReply>("vision", {
  env: { MODEL_DIR: modelDir },
  onMessage: (reply) => this.#settle(reply),
});
worker.send({ id, frame });
await worker.stop();
```

- **The declaration is the whole contract.** A name is letters, digits, `-` and `_`; an entry is a `.ts`, `.mts`,
  `.js` or `.mjs` path relative to the `akan.config.ts` that declares it. A bad name, an absolute path or another
  extension stops the config load, and an entry file missing at build stops the build, each naming the key.
- **A lib declares the workers its own code spawns**, in `libs/<lib>/akan.config.ts`, and every app that depends on
  the lib builds and runs them with nothing repeated in the app. An app's own entry of the same name wins; two libs
  an app depends on that name different files for one worker stop the start, test or build until the app's config
  picks one. `akan test <lib>` runs the lib's workers and those of the libs it depends on.
- **`akan build` writes `workers/<name>.js`**, each worker an entry of its own bundled like the server (the same
  externals, the same server env plugin), never a chunk of `server.js`. The image and a desktop app's server carry
  the folder. In a source run (`akan start`, `akan test`) there is no built file, so the worker runs from its
  declared source; a worker added to the config needs the dev server restarted.
- **Keep the entry out of the layer barrel.** A dotted file name (`vision.worker.ts`) or an underscore folder
  (`srvkit/_vision/`) is left out of the generated `index.ts`, so the server never loads what the worker imports.
  The entry imports what it needs by path, never the `srvkit` barrel or `server.ts`.
- **`AppWorker.spawn(name, options)`** starts it with the Bun that runs the server and returns at once.
  `AppWorker.pathOf(name)` is the file it runs, for code that spawns by hand; an undeclared name throws
  `AppWorkerError` (`workerNotDeclared`).
- **The server's env does not reach the worker.** It gets what a process needs to start (`PATH`, `HOME`, the temp
  folder, `TZ`) plus `options.env`, and Bun loads no `.env` file for it, so a secret of the server is handed over by
  name or not at all. `inheritEnv: true` hands over everything.
- **Output is relayed to the server's logger**, line by line: stdout as `info`, stderr as `warn`, under
  `Worker:<name>` or `options.logger`.
- **`onMessage` opens an IPC channel**: the worker's `process.send(message)` arrives there, and `worker.send(message)`
  reaches its `process.on("message")`. Without `onMessage`, `send` throws `workerNotConnected`, as it does while the
  worker is down.
- **A worker that exits with an error or on a signal is started again**, after 1s, doubling up to 30s, and back to 1s
  after a message or a run longer than the cap; `restart: { minMs, maxMs }` sets the delays and `restart: false`
  leaves it down. An exit with code 0 is the worker finishing: it stays down. `onExit(exitCode)` hears each exit
  `stop` did not cause, `null` for a signal.
- **`stop()`** sends SIGTERM, then SIGKILL after 2s, and resolves once the process is gone. When the server process
  exits, every running worker gets SIGTERM; a server killed with SIGKILL leaves its workers running, so a worker that
  must not outlive it is given `onMessage` and exits on its own `process.on("disconnect")`.

## Native Apps — The `native` Section

An app's iOS, Android and desktop (macOS, Windows, Linux) apps are the `native` section of its `akan.config.ts`.
Each ships the CSR bundle on the native runtime, so one set of pages serves the web and every app.

```ts
const config: AppConfig = {
  native: {
    appName: "Board",
    appId: "com.example.board", // or one per platform: { default, ios, android, macos, windows, linux }
    version: "1.2.0",
    buildNum: 12,
    indexPath: "/explore", // the first page, and where a deep link's stack and a back with no history land
    permissions: ["camera", "push"],
    plugins: ["file-picker", "keep-awake"],
    deepLinks: { schemes: ["board"], domains: ["board.example.com"] },
    ios: { teamId: "ABCDE12345" }, // universal links for deepLinks.domains
    android: { googleServices: "secrets/google-services.json", sha256CertFingerprints: ["…"] }, // FCM, app links
    desktop: { server: true },
  },
};
```

- **Without `targets` the app has one target, `default`** — the usual case, with every setting in the section
  itself; `native: { desktop: { server: true } }` alone is a whole desktop app that carries its server. Defaults:
  the app's folder name for `appName` and `fileName`, an id made from the repository's and the app's names for
  `appId`, `0.0.1` and `1`.
- **To let the user choose a person, add the `contact-picker` plugin, not the `contacts` permission**; `calendar`
  adds an event the same way. Google Play refuses `READ_CONTACTS` where the picker would do.
- **An app that calls a local network device sets `localNetwork: { access: true }`** and first asks with
  `localNetwork.requestPermission()`.
- **A target is another app made from the section.** It has the section's shape minus `targets` and overrides it
  field by field: plain objects merge key by key — `ios`, `android`, `desktop`, `deepLinks`, `updates` and the
  objects inside them — and every other value replaces the section's, a list included, so a target's `plugins` or
  `permissions` is its whole list. An `icon` or `splash` object is one value. Once `targets` is declared, only the
  targets it names are built:

  ```ts
  native: {
    appId: "com.example.board",
    plugins: ["file-picker"],
    targets: {
      board: {},
      lobby: { appId: "com.example.lobby", plugins: ["file-picker", "keep-awake"], desktop: { recovery: "reload" } },
    },
  },
  ```

- **A platform section may name its own `indexPath`**, which wins on that platform: `indexPath: "/mobile"` with
  `desktop: { indexPath: "/" }` opens the phones on `/mobile` and the desktop app on `/`, from one target, so no
  command needs `--target`. It moves the dev build's first page and the `indexPath` its bundle carries alike.
- **A phone app opened within six hours of being left keeps its back stack**, for the same account and language; past
  that it opens on `indexPath`. A launch deep link lays its own stack.
- **`basePath` is the client a target opens.** An app with no basePaths leaves it out. Without `targets`, the one
  target opens the basePath named like the app when there is one; in an app with basePaths, a target that names
  none is a template, and `--target <basePath>` builds that client from it.
- **A build calls its target's `serverUrl.<env>`** (an origin), else the first `routes` domain of its basePath, else
  `<app>-<env>.<serveDomain>` with a warning; `AKAN_PUBLIC_SERVER_URL` wins. `bundle.json` records the address.
- Every native command takes `--target <name>`. `build-*`, `release-*`, `update-keygen` and `publish-update` also
  take `all`; `start-*` and `pack-update` handle one target at a time.
- **Everything a build makes is under `dist/native/<app>/<target>/`**: `build/<platform>` (`build-ios`,
  `build-android`, `build-desktop`), `dev/<platform>` (the dev builds `start-*` run), `updates` (what
  `publish-update` signs and `pack-update` packs), `web` (the bundle the app loads) and `bin`. It sits outside
  `dist/apps/<app>`, which every `akan build` empties, so a signed release waiting for upload survives the next
  build; `akan start` leaves it alone too. A release build adds `symbols/`, which its crash reports are read with.
- **`start-ios` / `start-android` / `start-desktop` run a dev build that loads its pages from `akan start`.** It has
  to be running — except for a desktop app that carries its server, which starts it when none of this checkout
  answers. `--release true` runs a release build of the app's own bundle instead. On macOS it opens the app as the
  Finder does, so camera, microphone and notification prompts name the app, not the terminal.
  macOS asks for notifications once per bundle id, dev or release: a prompt still open when the app quits is a
  refusal, undone only in System Settings › Notifications. An app in `/tmp` or `$TMPDIR` cannot ask.
- **A desktop app builds only for the computer that builds it** — a `.app` on macOS, and an unsigned folder on
  Windows and Linux. `build-desktop --installer true` adds what a person downloads: a per-user NSIS setup on Windows
  (`/S` installs silently), a dmg on macOS, and on Linux an AppImage (it needs `mksquashfs`, and cannot update
  itself) beside a `.tar.gz` whose `install.sh` installs the app folder for the user in `~/.local/opt/<app id>`, the
  install `updates` replaces. The dmg opens on a drag-to-Applications window with the app's
  icon on the mounted disk, laid out without Finder so CI builds it too; `native.desktop.dmg` (per target as well)
  replaces the background (`background`, `background2x` for Retina) and moves the window and the icons (`window`,
  `iconSize`, `textSize`, `app`, `applications`, in points) — the default background lines up with the default icon
  positions only. `--arch arm64|x64` builds a Windows or Linux app for the
  other CPU of that OS: the Rust library, Bun's executable, the server's `bun install --cpu` and each `bin` file
  follow it, and a server addon with no binary for that CPU stops the build. A macOS app is Apple silicon only —
  Intel Macs are not a target, so `--arch x64` on macOS is refused.
- **A release is signed only with `--sign` and notarized only with `--notarize`** (`build-desktop`,
  `publish-update`); the environment names the identity and never decides to use it, so a shell exporting a Developer
  ID signs and uploads nothing unasked. Every release build and every `publish-update` of a target that carries a
  server, signed or not, first searches that server for every secret value of the workspace's server env files and
  refuses with the paths; an env file it cannot evaluate stops the release too, and a debug build is not searched.
  One line then names the identity and the service the app goes to.
- **`release-ios` signs with what Xcode keeps**; `AKAN_NATIVE_IOS_IDENTITY` and `_PROFILE` choose among several.
- **A macOS release for download is signed with a Developer ID and notarized.**
  `AKAN_NATIVE_MACOS_IDENTITY` names a keychain identity, or `AKAN_NATIVE_MACOS_CERTIFICATE` +
  `_CERTIFICATE_PASSWORD` a `.p12` the build imports into a keychain of its own (a CI runner);
  `AKAN_NATIVE_MACOS_NOTARY_KEY` + `_KEY_ID` + `_ISSUER` (an App Store Connect API key) or `_NOTARY_PROFILE` are the
  credentials `--notarize` staples the app and the dmg with. Every Mach-O file — the server's addons and `bin` included — is
  signed inside out with the hardened runtime and a timestamp; the executable gets Bun's JIT entitlements and the
  camera's or microphone's when a usage text asks for them, and `desktop.entitlements` adds the app's own; one outside
  `com.apple.security` needs `desktop.provisioningProfile`, a `.provisionprofile` that allows it. Only an app with one
  has `secureStorage.setLocked` / `getLocked` on a Mac, a secret the system hands out after Touch ID or the password; a
  phone (Android 11 on) has them beside the `biometric` plugin.
  `publish-update --sign` signs with the same identity, since the updater checks the installed app's signature. Without a
  Developer ID the build warns, because Gatekeeper blocks a downloaded copy.
- **A Windows release is signed with Authenticode.** `AKAN_NATIVE_WINDOWS_CERTIFICATE` +
  `_CERTIFICATE_PASSWORD` (a `.pfx`), `AKAN_NATIVE_WINDOWS_THUMBPRINT` (a certificate in the store, a token's or an
  HSM's), or `AKAN_NATIVE_WINDOWS_SIGN_COMMAND` (a JSON array run per file with `{file}`, e.g. signtool with Azure
  Trusted Signing's dlib) signs every PE file of the app — the server's `.node` and `bin` included — the setup program
  and the uninstaller it writes, SHA-256 with a timestamp (`AKAN_NATIVE_WINDOWS_TIMESTAMP_URL`).
- **`updates: { url, publicKeys }` lets an installed app update itself** — the whole app on a desktop, the web
  bundle on a phone. `akan update-keygen <app>` makes the signing key once
  (`~/.akan/native/keys/<app id>.update.key`, or the path `AKAN_NATIVE_UPDATE_KEY` names) and prints its public
  key. List the online signing key first and offline spares after it (up to three): a binary trusts all of
  them, phone or desktop, and a key may revoke only the keys listed before it, so a leaked key cannot lock out its
  spares. Only a desktop app built before protocol v2 (akanjs 3.1.1) trusts the first alone; `publicKey` is the one-key
  form. `akan publish-update <app>` builds and signs a release
  into `updates/`: upload that release's files to `url` and its manifest last, or let
  `--upload s3://<bucket>/<prefix>` do it (credentials and endpoint from `S3_*` or `AWS_*`; a release file the bucket
  holds is skipped), which sends that release alone, and nothing when it is missing or fails a check. Never upload the
  folder whole: a phone's is also where `pack-update` writes by default.
  A phone reads only `<url>/<platform>/<channel>/<nativeApi>.json`, so each store generation on a channel takes its
  own fixes.
  `akan pack-update` writes an unsigned pack for whoever holds the key and records it in `<out>/pack.json`: a phone's
  web bundle (exit 2 when `--against` says it needs a new store build), or with `--platform desktop` this OS's app
  archive, with the delta from `--previous <archive>`; the holder signs its template with `fillManifest`,
  `manifestBytes` and `updateEnvelope` of `akanjs/native/api`. `publish-update --republish <bundle>` signs an earlier
  desktop release again as the newest: a rollback with no build, of another OS too (`--platform windows --arch x64`). `akan push-update` packs and uploads to the Akan
  Cloud project that holds the key, and `akan register-binary` registers a store build after `release-*`. A release
  that hangs is rolled back while the app runs, and `report: { url }` has an app, phone or desktop, post what became
  of each release (applied, confirmed, rolled back and why) at its next launch, so rollback rates are visible. `devtools: true`
  opens the web inspector of a release build for an internal test target. The channel is the backend env the binary was built for unless `channel` names one;
  on a desktop, `updates.setChannel({ channel })` moves the installed app to another manifest until set back with
  `null` — a server putting a device on a pilot channel — and never to a release older than the one running. A
  release that does not come up is rolled back to the one before.
- **Push on a desktop comes from the app's own server**: `permissions: ["push"]` brings it, the app holds one
  connection while it runs, and nothing arrives while it is closed. `desktop.quitOnLastWindowClosed: false` (default
  `true`) keeps it running with its windows closed.
- **An unattended screen** — signage, a kiosk — takes `desktop.recovery: "reload"` (a crashed page loads again,
  and the app relaunches when the webview ends), `desktop.window: { fullscreen, skipTaskbar, frameless }`,
  `desktop.screenCapture: "auto"` (Windows answers `getDisplayMedia()` with the first screen, no picker) and
  `android.autoplay` (media plays with sound without a tap). Its carried server takes `desktop.server: { restart:
  "forever", watchdog: true }` — restarted after every crash, never given up on, and killed and restarted when its
  health route stops answering (every 10 s, 3 misses; `{ intervalMs, failures }` to tune) — and
  `desktop.webview2: "standalone"` puts the whole WebView2 Runtime (~200 MB) in the Windows setup for a PC offline at
  install. `desktop.server.env` adds variables to the server's start; the build refuses a secret-named one and those
  the stage owns. The `window` plugin places it: `placeOnDisplay({ index, bounds, unit: "physical" })` puts a window
  on one display in that display's device pixels — a 640×128 LED panel — lowering the minimum size to fit, beside
  `setAlwaysOnTop`, `setCursorVisible` (which hides the pointer over its external views too, on Windows) and
  `setDecorations`. `native.backgroundColor` (or `{ light, dark }`) is what a window and an external view show before
  their page paints, so a dark board never flashes white, and `desktop.publisher` names who publishes a Windows app in
  Apps & features and its executable's company (the app name when unset, never Bun's own).
- **A companion window** — a figure floating over the desktop — is `createWindow({ path, width, height, minWidth,
  minHeight, frameless, transparent, alwaysOnTop, skipTaskbar, focusable: false, visibleOnAllWorkspaces,
  auxiliary: true })`; `setIgnoreCursorEvents` lets clicks through it. `level: "status"` lifts it over the Dock,
  `activates: false` leaves the user's app in front on a click, `contentProtection` keeps it out of screen capture.
- **A third-party page shown first-party** — a scoreboard, a menu board — is the `external-view` plugin, listed in
  `native.plugins`: a webview over the window with a browser profile of its own, its top level held to the origins it
  was opened for while its frames load web content from anywhere, with an init script that runs in the top document
  only, `evaluate`, a trusted `sendKey`, `capture`, and `loadFailed` / `gone` (it reloads, or is rebuilt, by itself;
  the reason is `terminated` on macOS, and `rebuildFailed` when a rebuild failed and the view is closed, to be opened
  again) / `consoleMessage` events. Every method on Windows and Linux, where a visible view also holds the keyboard
  focus and no `consoleMessage` is sent; macOS 14+ lacks `sendKey` and `setMuted`. A view opens only the
  exact origins `native.desktop.externalView.allowOrigins` lists (none without it), over the calling page's own window:
  its own `allowOrigins` narrow within them, and opening it again while it is open never adds one. Closed, its id opens
  again for any listed origins with the same profile, which belongs to the id. `evaluate` and `initScript` need
  `desktop.externalView.evaluate: true`, `sendKey` needs `desktop.externalView.sendKey: true`.

## A Desktop App's Server — `bin` And `trustedDependencies`

A desktop app whose `native` section, or target, declares `desktop: { server: true }` carries the app's server:
`akan build-desktop`, `start-desktop --release` and `publish-update` put the backend `akan build` made into the
app — everything the backend build wrote (the `.js`, `akan.build.json`, `private/`, a bundled package's `.node`,
`.wasm` or file asset) but the Dockerfile and its `akan.env.json`, the RSC worker, the console, `csr/` and
`public/` — and install its packages first with `bun install --production --prefer-offline`, before `akan build`
runs. `start-desktop` without `--release` starts `akan start` beside the app when no dev server of this checkout
answers. The setting is the app's backend, so it does not change under an installed app: an update whose release
carries a server when the app has none, or none when it has one, is refused, and switching means a reinstall.
`desktop: { server: { omit: ["rclnodejs"] } }` carries the server without packages only the image needs — an addon
tied to the image's system, code only a process the app never starts loads — and whatever only they pull in; the
image keeps them, and the server's own bundle must not import them. A package another dependency still installs
stops the build, naming who needs it. So does a native addon that would not load on a user's computer: no binary
for the app's OS and CPU, a link outside the system, or a `binding.gyp` its install never compiled. It runs as an API-only edge server in database mode `single` (SQLite), on a loopback port the launcher picks — the last session's when
it is free, which is not a guarantee, so a provider that needs an exact redirect URI signs in through a cloud
server's adapter. It refuses a `Host` other than its own, but any program on the computer can still call that port:
guard its endpoints as a network server's. It runs in one process, so a `main.ts` or an env asking for replicas (`replica`,
`solo: false`, `AKAN_SOLO=false`, `AKAN_REPLICA`, `AKAN_COMMAND_TYPE=start`) does not boot in the app. Its data lives in the app's local data folder (`%LOCALAPPDATA%\<id>\server`
on Windows, never Roaming; `server-debug` for a `--debug` build). It trusts the OS certificate store, and of the
user's environment it takes a fixed set and nothing else: the system's own (`PATH`, `HOME`, the temp folder, `LANG`,
`TZ`, Windows' folders and `ComSpec`), the desktop session a `bin` tool needs for the screen or the audio server
(`DISPLAY`, `XAUTHORITY`, `WAYLAND_DISPLAY`, the session bus, `PULSE_*`, `XDG_*`), and the proxy and CA variables
(`HTTP(S)_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`).

**Everything it carries is on the user's computer, readable.** That is `private/` as it is — each lib's too, under
`private/libs/<lib>` — and the server env of the one environment the build is for (`--env`: `debug` for
`build-desktop`, `local` for `start-desktop --release`, `main` for `publish-update`, unless named): the build keeps
`env/env.server.<env>.ts` and swaps every other environment's file for exports that refuse to be read. The server env
each lib exports as its defaults (the lib's `env.server.testing.ts`, spread into every environment by
`env.server.type.ts`) ships as well. Keep a key in those files only if every user of the app may hold it; a secret the
server needs belongs to a cloud server its adapter calls. There is no `public/`: a file the server reads at runtime
goes in `private/` and is read from `AKAN_APP_DIR` (the folder `server.js` sits in), never from `process.cwd()`, which
is the app's data folder.

**Nothing from `docker` reaches it.** `preRuns`, `postRuns` and a whole Dockerfile install into a Linux image the
desktop app never runs in, and the build warns when an app has them and carries no `bin`. What the server needs
from them comes one of two ways:

```ts
const config: AppConfig = {
  trustedDependencies: ["rclnodejs"],
  bin: {
    ffmpeg: {
      "darwin-arm64": {
        url: "https://files.example.com/ffmpeg-7.1-lgpl-darwin-arm64.zip",
        sha256: "…",
        file: "ffmpeg-7.1/bin/ffmpeg",
      },
      "win32-x64": { url: "https://files.example.com/ffmpeg-7.1-lgpl-win64.zip", sha256: "…", file: "bin/ffmpeg.exe" },
      "linux-x64": { path: "tools/linux-x64/ffmpeg" },
    },
  },
};
```

- **An executable the desktop app spawns goes in `bin`** — its server's code or its native plugins, whether or not
  it carries a server — keyed by the name the code spawns and then by
  `${process.platform}-${process.arch}` (`darwin-arm64`, `darwin-x64`, `linux-arm64`, `linux-x64`, `win32-arm64`,
  `win32-x64`) — Node's names, unlike an update feed's folder, which is `<os>-<arch>` with the OS spelled `macos`,
  `windows` or `linux` (`windows-x64/<channel>.json`). A source is `{ url, sha256, file? }` — downloaded when the app is built, refused unless it hashes
  to `sha256` (so plain http is as safe as https), kept in `apps/<app>/.akan/cache/bin/<sha256>` — or
  `{ path, file? }`, relative to the `akan.config.ts` that declares it. `file` is the executable inside an archive
  (`.zip`, `.tar.gz`, `.tgz`, `.tar.xz`, `.tar.bz2`, `.tar`), unpacked with the OS's own `tar` (`unzip` for a zip
  on Linux).
- Only the building computer's platform is fetched, and an entry without it fails the build instead of the user's
  call. `build-desktop` and `start-desktop` copy the file into the app's `bin/` (keeping `.exe` on Windows), sign it
  with the app on macOS, and put that folder first on the app's PATH. The server's `spawn("ffmpeg")` needs no change
  and finds the carried file even in an app launched from the Finder, whose PATH is only
  `/usr/bin:/bin:/usr/sbin:/sbin`. A native plugin finds the folder in `ctx.binDir`: Bun's own `spawn` and `which`
  without `env` read the environment the app started with, so a plugin passes `env: process.env` to run one by name,
  or calls `ctx.spawn([name, …])`, which also finds a tool the user installed (on the login shell's PATH,
  `ctx.userPath()`) and ends the child with the app, a crash included.
  The server passes it too when it spawns a carried `bun build --compile` executable: the shell starts the server as
  Bun with `BUN_BE_BUN=1`, which akanjs takes out of `process.env` at boot, and a child spawned without `env` still
  inherits it and runs as Bun's own CLI instead of the tool.
- **One file per entry, so carry a static build.** A build that loads its own shared libraries — a `-shared`
  archive, or Homebrew's ffmpeg with its 55 dylibs — runs on the computer that built it and nowhere else.
- **A lib's `bin` reaches only the apps that depend on it**, unlike its `docker` steps; the app's own entry of the
  same name wins, and two libs that declare one name differently fail the build.
- **The image carries the Linux entries.** `akan build` fetches each entry's `linux-x64` and `linux-arm64` file into
  the build's `bin/amd64/` and `bin/arm64/`, and the Dockerfile puts the one its `TARGETARCH` names first on PATH
  (`ENV PATH=/workspace/bin/$TARGETARCH:$PATH`), ahead of a copy a `docker.preRuns` step installed. An entry with no
  Linux file is left to `docker.preRuns`, and an app that writes its own Dockerfile adds that `ENV` line itself.
- **`akan start` carries nothing**: it warns when a declared name is not on this computer's PATH, where a dev
  server that spawns it by name fails. Install it there yourself.
- **A package that builds itself at install goes in `trustedDependencies`.** `bun install --production` runs no
  dependency's install or postinstall script unless the package is trusted, so an addon with no prebuild arrives
  unbuilt and fails at its first call. The list lands in the built `package.json`, so it applies to the image and to
  the desktop server alike, and a lib's list reaches the apps that use it.

**Carry an LGPL ffmpeg.** A build configured with `--enable-nonfree` may not be redistributed at all — the macOS
binary npm's `ffmpeg-static` downloads is one — and a `--enable-gpl` build obliges you to offer its source. An LGPL
build has no `libx264`, so encode H.264 through the OS's encoder: `h264_videotoolbox` on macOS, `h264_mf` on
Windows, VAAPI or NVENC on Linux. Codec patents are a separate question to settle before shipping.

**A server bound to its machine stays a service.** A server that needs a whole environment — ROS, system services,
root to change the network or the clock — runs as a service on that machine (the image), and the desktop app's
target leaves `desktop.server` off and names it in `serverUrl`. A carried server runs
as the signed-in user and stops with the app, and so does what it started. On macOS and Linux the server leads its
own process group: quitting the app ends the group, and when the app was killed or crashed — even while the server
was still starting — the server sees its parent gone and ends the group itself, SIGTERM first and SIGKILL a second
later for whatever ignored it. On Windows the job object ends them all with the app. A process started `detached`
leaves the group, or the job, and keeps running.

**An edge server carries no cloud secret.** The carried server runs `operationMode` edge, and the same app's cloud
deployment runs cloud: a module whose `serve(ref, { operationMode: ["edge"] }, …)` lists the modes it belongs to mounts
in those alone, and `modules: ["@edge"]` (or `AKAN_MODULES=@edge`) names every module that lists edge, with what they
inject, cascade to and hold a relation to. `desktop: { server: { profile: "edge", modules: ["@edge"] } }` builds the
carried server that way: `env/env.server.<env>.edge.ts` is bundled in place of `env/env.server.<env>.ts`, which never
enters it, and the build evaluates the profile file with no app env and refuses one whose secret-named keys hold a
value — a `process.env.X ?? "literal"` counts as the literal. Signing, encryption, master and session keys, `pwd`, a
`…dsn` and a connection string are secret-named, and a URL holding a password or a secret-named query parameter is a
secret under any key. The profile may spread `libEnv`, and the lib defaults it reaches are checked as the bundle
carries them; a profile that imports the file it replaces is refused. Each lib's env defaults (`env.server.testing.ts`) are
swapped the same way: for the lib's `env/env.server.testing.edge.ts`, held to the same check, or for the defaults with
every secret-named value left out, which the build names in a debug line (`AKAN_PUBLIC_LOG_LEVEL=debug`) — and a
default a JSON snapshot cannot carry (a function, Map, Set, Date, class instance, bigint or non-finite number) is
refused unless the lib has its profile file.
`akan build <app> --profile edge` does the same for an image. `docker.variants.<name>.profile` carries the checked
profile beside the environment's own file (or `--profile`'s), whose secret values still leave the image: the server
evaluates one of the two, the profile's under `AKAN_ENV_PROFILE` (set by the variant, never by `docker.env`), and a
profile the build did not carry stops the boot (`envProfileUnbuilt`). A module listing only edge does not mount under
`akan start` (local): list `local` too to develop it there.

**A file the user picks reaches the server as a grant, never as a copy or a path.** With `"file-picker"` in
`native.plugins`, `filePicker.pickFiles({ forServer: true })` (also `pickDirectory` and `saveFile`,
from `akanjs/client/native`) copies nothing, whatever the size: its FileRefs serve the originals for a preview, and
each result carries a `grant`. The page hands the grant to an endpoint, and the server exchanges it:

```ts
const input = await NativeFile.resolve(grant, "read"); // "write" for a saveFile grant, "folder" for pickDirectory
const clip = await NativeFile.resolveIn(folderGrant, "day1/a.mp4"); // refused if it climbs out of the folder
```

The carried server asks the shell that showed the dialog over its IPC channel, so it reaches what the user picked
and nothing else, and no page ever holds a path. Behind a dev build `akan start` checks the grant's signature
against a key in `~/.akan/native` instead, in `operationMode` local only; every other server refuses a grant.

**A secret the user gives the server is kept by the OS, never in a file.** `NativeSecret.set(key, value)`,
`get(key)` (null when none is kept) and `remove(key)` from `akanjs/server` reach the OS credential store through the
shell that carries the server — the macOS Keychain, the Windows Credential Manager, the Secret Service on Linux — in a
store of the server's own, apart from the page's `secretStorage`, so no page script reads it. Anywhere but a carried
server `NativeSecret.available` is false and every call rejects: keep secrets in the env there. On macOS without a
Team ID signature, any program of the same user can read the store's key through `security`, as with
`secretStorage`.

**A phone app goes on doing only what `native.background` names** once it leaves the screen, and the stores ask why for
each name, so name what the app is for. `"audio"`: a sound the user started plays on, with `navigator.mediaSession`
(title, picture, handlers) on the lock screen; Android's web view has none without it. `"transfers"`: files move with
`transfers.download` / `upload` (`akanjs/client/native/transfers`) behind another app and over a restart; the page hears
the kept `end` event when it is open again (a `File` of the app: `st.do.sendFileInParts`).

**`apps/<app>/background.ts` runs without a window**: `export default background({ push, transfer })` (`akanjs/client`),
the names written out, for a silent push (`pushNotificationServer.sendSilent(targets, { data })`) and a transfer's end no
page in front listens to. One event at a time, 25 seconds, the `signal` of the second argument aborting at 20; `false`
says there was nothing to do. `fetch`, `storage` and the plugins that need no window work; the build refuses a component
or a store. Phones drop such pushes at will, so what the app shows is read again when it opens. Call
`refreshSession` before a signed-in `fetch`, and try a handler with `background.run("push", { data })` in a debug build.
With `native.background: ["schedule"]`, `schedule: { news: { every: "6h", run } }` runs again and again, never sooner than
`every` (`"15m"` at least) and on a phone often much later; `charging: true` waits for a charger and gets five minutes. A
desktop app keeps the time while it runs, with `native.desktop.quitOnLastWindowClosed: false` after its window is closed.
With `native.background: ["location"]` beside `permissions: ["location"]`, `track` (`akanjs/client/native/track`) writes the
user's way to a file behind other apps: `start({ title, distance })` on the screen, `point` to draw, `points({ after })`
for what came without the page, `stop()`. The `positions` handler gets the new ones about once a minute.
`native.background: ["places"]` wakes the `place` handler (`{ id, event: "enter" | "leave", at }`) at the 20 places of
`places.set()` (`akanjs/client/native/places`), on Android up to half an hour late. It needs the "always" permission in two steps and the app's
own `native.ios.infoPlist.NSLocationAlwaysAndWhenInUseUsageDescription`; both stores ask why.
`native.background: ["recording"]` beside `permissions: ["microphone"]` lets a `getUserMedia` recording that began on the
screen go on behind other apps; write the `MediaRecorder` pieces to a file as they come. The camera stops.
What waits on the device is the signed-in person's and goes when they sign out: ask `background.left()` first.

**Devices belong to the shell, not the server.** Displays and their changes (`screen`), windows placed on them
(`window`), the system volume and mute (`volume`), global shortcuts (`global-shortcut`), keep-awake (`keep-awake`),
printing one element with or without a dialog (`print`), Touch ID and Windows Hello (`biometric`) and launch at login
(`autostart`) are native runtime plugins, each added to `native.plugins`. Every builtin plugin's page API is
`akanjs/client/native/<id>` (`akanjs/client/native/window`, `…/screen`, `…/global-shortcut`), imported in a `webkit/`
hook; `volume` and `filePicker` also come from `akanjs/client/native` itself. A capability the shell
lacks is added there: an app's own plugin runs as Bun code in the plugin host and cannot add a native shell op.
`isNativeApp()`, `isNativeShell()`, `nativePlatform()` and `desktopPlatform()` come from `akanjs/client`, which starts
the native runtime only inside a shell. A static import of `akanjs/client/native` loads `@akanjs/native/core` on every
web page that reaches the file, so an app's store, or its own hook a web page also renders, loads the plugin on first
use behind the check: `if (isNativeApp()) await (await import("akanjs/client/native/push")).push.register()`.

**A device on a serial port is the server's**: `SerialPort` from `akanjs/server`, as in
`await using port = await SerialPort.open(path, { baudRate: 9600 })`, then `write`, `readLine({ timeout })` or
`for await (const bytes of port.readable)`; `SerialPort.list()` names the ports. Never the `serialport` package: under
Bun it ends the whole process as it opens a port. A barcode reader types like a keyboard and needs neither, and a
receipt printer goes through `print` first: `sendRaw`, with `native.desktop.print.sendRaw: true`.

**A Bluetooth LE device is the page's**: `permissions: ["bluetooth"]`, then
`scanDevices({ services: ["180d"] }, onDevices)` and `connectDevice(id, { reconnect: true })` from
`akanjs/client/native/bluetooth`, whose `read` and `subscribe` give a `DataView`. A browser has only `pickDevice`, from a
click; Safari and Firefox have none of it. With `background: ["bluetooth"]` too, `keepDevice(id, { title,
subscribe })` from `akanjs/client/native/bluetooth-background` stays connected on phones while the app is out of sight:
`onKeptDevice` hears it on the screen, the `device` handler of `background.ts` otherwise. A preview.

**An NFC tag is the page's**: `permissions: ["nfc"]`, then `nfc.readTag({ message })` and `nfc.writeTag({ records })` from
`akanjs/client/native/nfc`, on phones and in Chrome on Android. A record is a `url`, a `text`, a `mime` or an `other`, and
`error.data.reason` names a refusal. The App ID needs NFC Tag Reading. A preview.

**Health data is the page's**: `native.health: { read: ["steps", "sleep"], write: ["weight"], page: "/privacy" }`, `page`
being the route that says what the app does with it. From `akanjs/client/native/health`, on iOS and Android 14+:
`requestAccess()`, `readDaily({ type, from, to })` by ISO day, `readSamples`, and `writeSamples` with the app's own `key`.
A refused read is an empty list, never an error; skip samples with `own: true` when adding the app's records. Never log a
value. A preview.

**A plugin the app or lib owns lives in `native/<id>/`**, the folder named after the plugin id: `native-plugin.json`
beside its page API (`src/index.ts`, `definePlugin` from `akanjs/client/native`), its desktop part (`src/desktop.ts`,
`defineDesktopPlugin` from `akanjs/native/desktop`), Kotlin and Swift. Every mobile and desktop target ships it; a
lib's reach only the apps that depend on it, and the app's own wins an id. An outside library is added with
`akan add-native-library <group:artifact:version> <app|lib> --plugin <id>` (iOS: `https://<repo>@<version>` with
`--product`) and pinned in the app's `native/native.lock.json` (`akan lock-native`), a repository's login in
`AKAN_NATIVE_LOGIN_<HOST>`. `ios.extensions` in the manifest brings an iOS app extension in Swift, whose App ID
`<bundle id>.<suffix>` needs a profile. On its platform a lib's plugin with either ships only where `native.plugins`
names it.
A `webkit/` hook alone imports its page API (`../native/<id>/src`); pages and components call the hook. A plugin
throws `AkanNativeError`, which its bridge carries back to the page, so `no-throw-raw-error` exempts a root `native/`
folder.

**A page's storage and browser APIs follow the shell, not the browser.** A native shell serves the page from
`app://localhost` on iOS, macOS and Linux, which keeps no cookies: `document.cookie` reads `""` and a write is
dropped, so the value exists in the browser and vanishes in the app. Web Storage does work in the shells, but it
bypasses the store akanjs picks per platform (the shell's Preferences in an app) and throws during SSR. So app and lib
code never touches `document.cookie`, `localStorage` or `sessionStorage` (`no-document-cookie`, `no-web-storage`): it
uses `getCookie` / `setCookie` / `removeCookie`, `storage`, and `secretStorage` for tokens and credentials, all from
`akanjs/client`. `setCookie` writes `path=/; SameSite=Lax; Secure`, and an options object overrides only the keys it
names — pass `sameSite: "none"` only for a cookie a cross-site POST must carry back, and `maxAge` (seconds) for one
that outlives the browser window. A language is kept with `router.keepLang(lang)`, not a cookie of your own; a web
proxy sets one with `AkanResponse.next({ response: { headers } })`. `getCookie` reads a name sent
twice as unset, since a sibling subdomain can plant a second copy; server code reads `cookieJar()` from
`akanjs/fetch`, or `CookieJar.parse(req.headers.get("cookie"))`, never `req.cookies`. Browser APIs an app WebView lacks
stay in a `webkit/` hook that branches on `isNativeApp()` from `akanjs/client`, which is where the app side goes
too (`no-web-only-api-outside-webkit`, a warning): `navigator.share` / `canShare` (Android's WebView has none),
`navigator.serviceWorker` and `Notification.requestPermission` / `.permission` (no app page has them),
`navigator.geolocation` (use `useGeoLocation` from `akanjs/webkit`) and `navigator.vibrate` (iOS has none; use
`haptics`). They are legal on the web, so the rule does not ban them; a root `native/` folder is out of its scope,
since a plugin's web part is where those APIs belong.

## Database Modes — `database` In `akan.config.ts`

| mode | database | cache · queue · pubsub | runs as |
|---|---|---|---|
| `single` | SQLite file | SQLite files (Solid) | one container |
| `multiple` | one SQLite file (WAL) on a host volume every container on that host opens | Redis | containers on one host |
| `cluster` | Postgres | Redis | pods on several servers |

- **`database: { modes: ["single", "cluster"] }` is what the build can run in**; the first is what `akan start`
  runs. `akan build` carries the drivers of every declared mode (`multiple` → `bullmq`, `ioredis`; `cluster` adds
  `postgres`).
- **A deployment names its mode with `AKAN_DATABASE_MODE`**, and only a declared one. With one declared mode it may
  leave it out; with several it must name one — the fallback would be a SQLite file inside each pod. `akan start`,
  `build`, `script` and `console` resolve it the same way from the shell. One image can serve an edge site in
  `single` and a cloud cluster in `cluster`: declare both.
- **Where the data lives is the deployment's env, ahead of `env.server.ts`**: `SQLITE_DATABASE_PATH`,
  `AKAN_SOLID_DB_PATH`, `POSTGRES_URL` (or `POSTGRES_HOST`/`PORT`/`DATABASE`/`USER`/`PASSWORD`),
  `POSTGRES_INSIGHT_URL`. `REDIS_URI` is required outside local development. Pool size, SSL and
  prepared statements ride the Postgres URL (`?max=20&ssl=require`, `prepare=false` behind PgBouncer).
- **Uploads**: a deployed `multiple`/`cluster` app uses object storage, or a volume every instance mounts with
  `AKAN_STORAGE_SHARED=true`.
- **`runAdminSql` on Postgres reads as its own login role** holding base-column `SELECT` and nothing else:
  `CREATE ROLE <name> LOGIN PASSWORD '…'` with no other role granted, `POSTGRES_INSIGHT_URL` logging in as it, and
  `GRANT USAGE ON SCHEMA` from the DBA when the app does not own its schema. Every model table grants the role its
  base columns at boot. Without it the console refuses on Postgres; `_doc` is never readable either way.
- **`akan dbup`** starts what the workspace's apps declare (`--mode multiple` is Redis, `cluster` adds Postgres).
  **`akan db-export <app>` / `akan db-import <app>`** move every model table as stored rows through NDJSON files
  (`--dir`, default `local/transfer`) between whatever the shell's `AKAN_DATABASE_MODE` points at; a rerun
  replaces rows, search is rebuilt after, and sessions, queued jobs and uploaded files do not move. Out of a deployed
  SQLite app take `ops snapshot` and gunzip it: a copied `.db` lacks the rows still in its `-wal`.
- **`q.raw(sql)` is the dialect's own SQL** — `json_extract("_doc", '$.f')` on SQLite, `("_doc" #>> '{f}')` on
  Postgres. An app that runs in both modes avoids it.

## Operations — Snapshots, Restore And The `/_akan/ops` Channel

`GET /_akan/app/info` answers `{ appName, repoName, environment, operationMode }` on every deployment, values
the client bundle carries too, so a control plane can tell which app a host serves without a key. The rest is behind the
ops channel.

| surface | what it does |
|---|---|
| `bun main.js ops snapshot [--id] [--out] [--include-solid] [--uploads] [--allow-plaintext] [--json]` | `VACUUM INTO` a consistent copy, `integrity_check`, sha256, gzip, age encryption, `manifest.json`; `--uploads` lists the uploaded files with hashes |
| `bun main.js ops restore <manifest.json> [--identity <file>] [--allow-plaintext] [--allow-newer]` | offline only: verify, refuse migrations run after this build was made, keep the old file as `<db>.pre-restore-<ts>`, its log folded in or beside it, swap in one rename, count the listed uploads that are missing |
| `bun main.js ops uploads <manifest.json>` | read every listed upload, name the missing and changed; 1 if any |
| `bun main.js ops jobs list [<name>] [--args]`, `… rerun\|drop <name> <id>…` | the queue's jobs that failed for good; `rerun` gives one all its attempts again |
| `GET /_akan/ops/info` | the public info plus `akanVersion`, `buildId`, `serverMode`, `databaseMode`, `solo`, `startedAt`, `replicaIdx` |
| `POST /_akan/ops/snapshot` `{ id, includeSolid?, uploadUrls: { main, solid?, manifest } }` | 202; a child process snapshots, then PUTs each file and the manifest **last** |
| `GET /_akan/ops/snapshot/:id` | `running` → `uploading` → `done` \| `failed`; kept in memory, so a restart answers 404 |
| `POST /_akan/ops/migrate` `{ id, action, target?, params?, expect?, items? }` | 202; a child runs `ops migrate <action> … --json` for the token's `sub` |
| `GET /_akan/ops/migrate/:id` | `running` → `done` (`exitCode`, and `result`: the line `--json` printed last) \| `failed` (it printed none) |

- **The entry is the image's own `main.js`** — a production image carries no `akan` CLI. It reads
  the container's env — the `AKAN_PUBLIC_*` identity and the database paths — so run it with that env
  (`docker compose exec`), never a bare shell's.
- **Restore refuses while an app answers on `PORT`** and names it; `--force` is for a port another app holds.
- **The channel exists only when `AKAN_OPS_PUBLIC_KEY` is set** (Ed25519: PEM, JWK, base64 SPKI or raw 32 bytes).
  The control plane signs a short EdDSA JWS — `typ` `akan-ops+jwt` (`JWT` or none from an older control plane; any
  other `typ` is refused), `aud`, `iat`, `exp` at most 300s after `iat`, a `jti` the process refuses twice, and
  optionally `sub`, whom it acts for — and the host holds only the public half.
  `aud` is `<appName>/<environment>`, or `<appName>/<environment>/<AKAN_OPS_INSTANCE>` when that is set, and then
  only that, so none works on every host of the app. Verified calls get 30 a
  minute per process; every refusal is the same 401 and spends none of them, and an address refused 10 times in a
  minute gets 429 until it passes. A malformed key, or the machine token's own key
  (`AKAN_MACHINE_PUBLIC_KEY`), logs an error and leaves the app serving with the channel off.
- **A migrate job runs for the token's `sub`**, which the run records as its actor: apply, rollback and prune-indexes
  refuse a token without one, and a body naming `actor` is refused. Each option reaches the command as
  `--name=value`. One job runs at a time per process (409 meanwhile); the run's own lease keeps two hosts on one
  database apart. Jobs live in memory, so after a restart read the outcome from `list`. Polls count toward the 30 a
  minute.
- **The channel takes no storage credential.** It PUTs to the presigned URLs it was handed (`application/octet-stream`,
  the manifest `application/json`), plain http only to loopback. The manifest landing is the commit marker.
- **Snapshots cover the SQLite modes only.** `single` copies the main file and, with `includeSolid`, the Solid file;
  `multiple` copies the main file; `cluster` is refused. Paths follow the adaptors' env precedence
  (`SQLITE_DATABASE_PATH`, `AKAN_SOLID_DB_PATH`, `AKAN_SQLITE_DIR`); a solo process uses the path its adaptor
  actually opened, so a gateway deployment that moved the file in `env.server.ts` names it in the env too.
- **`AKAN_BACKUP_RECIPIENT=age1…[,age1…]` encrypts before upload** — age v1, by either key `age-keygen` makes
  (`age1…`, `age1pq1…`; not both in one list), which `age -d -i key.txt` opens. Outside local operation a snapshot
  refuses to run without it, the ops channel's job included, unless `--allow-plaintext` or `AKAN_BACKUP_PLAINTEXT=1`
  allows an unencrypted one. Restore takes `--identity` / `AKAN_BACKUP_IDENTITY_FILE`, or a file an operator already
  decrypted with `age -d -o <name without .age>`; given an identity, it refuses a manifest recording no encryption
  without `--allow-plaintext`.
- **The host keeps the newest `AKAN_OPS_SNAPSHOT_KEEP` (default 2) snapshots** under `AKAN_OPS_SNAPSHOT_DIR`
  (default `<db dir>/snapshots/<id>/`). Files are 0600 and each `<id>/` 0700; `AKAN_OPS_SNAPSHOT_FILE_MODE` (octal)
  sets another.
- **`AKAN_BACKUP_SCHEDULE="0 3 * * *"` has the server back itself up**, one replica per tick, to `AKAN_BACKUP_TARGET`:
  a folder that exists, or `s3://<bucket>/<prefix>` with
  `AKAN_BACKUP_S3_{ENDPOINT,REGION,ACCESS_KEY_ID,SECRET_ACCESS_KEY}`.
  Each server has its own folder there and keeps its newest `AKAN_BACKUP_KEEP` (7; `0` is all). Uploads are listed, not
  copied. A failure is reported as `internal:akan:backup`. `ops backup` takes one now; `AKAN_PREVIEW=1` schedules none.
- **`buildId` is `AKAN_BUILD_ID` when the deployment sets it**, else the git sha `akan build` wrote into
  `akan.build.json` beside `main.js` (`-dirty` when the tree was).
- **`operationMode` does not gate any of this** — the key does. `edge` means a production host outside the
  cluster: the console refuses it like `cloud`, `/mcp` starts off unless `AKAN_MCP=true` or `setMcp(true)`, and
  `operationMode: ["edge"]` on a `serve()` (the whole module) or an `init` / `interval` / `cron`
  runs it only there.

## Shipped Assets — `assets` In `akan.config.ts`

`akan build` copies the whole `public/` tree into `dist`, lib assets dereferenced, and that copy is the image.
**`assets: { pruneFonts, keepFonts }`** trims the fonts out of it that nothing reads. **Source trees are never
touched** — an app's and a lib's own `public/` keep every file, because one shared font folder is picked over
differently by every app that mounts it and by other repos.

**`webOnly`** globs keep `public/` files out of native apps.

```ts
const config: LibConfig = { assets: { keepFonts: ["fonts/Assistant-*.woff2"] } }; // libs/<lib>/akan.config.ts
const config: AppConfig = { assets: { pruneFonts: false } }; // emergency valve, not the normal escape hatch
```

- **A font with `optimize` on is a build input, not a runtime asset.** `FontOptimizer` subsets it into
  `.akan/artifact/fonts` and the emitted CSS points at `/_akan/fonts/*`, which `WebRouter` serves from the
  artifact — so the source in `public/` is never opened again. That is the bulk of what this drops, and it
  applies to the fonts the app *does* use, not only the ones it does not.
- **A face whose `weight` is a range (`"400 700"`) has its variable font's `wght` axis cut to that range**, and
  `split: "auto"` serves Latin and the 1,200 most common Hangul letters in a first, preloaded file and the rest of
  `subsets` (`["latin", "ks-x-1001"]` for Korean) in files a browser fetches when a page shows one of their letters.
  The app's own text moves no letter, so the file names outlive a deploy. Never write `unicode-range` in
  `declarations` for either.
- **The keep-set is derived per app, per build; there is no list of fonts to drop.** An exclude list would rot
  the moment another app or repo started using one of them, and nobody would know to update it. A font survives
  because ① its font declares `optimize: false`, so `FontCss.getRuntimeCss` emits the raw src; ② something
  references its filename — anything under `public/`, the compiled stylesheet, a client/server bundle, the CSR
  shell; or ③ a `keepFonts` glob names it.
- **`keepFonts` belongs to the `akan.config.ts` that owns the font**, written against that lib's or app's own
  `public/` (`"fonts/X.woff2"`, resolved to `libs/<lib>/fonts/X.woff2`). A lib shared across repos carries the
  reason its own CSS needs a font, instead of every mounting app rediscovering it in production.
- **A reference from a build bundle is ignored for an already-subset font.** Every route file's `fonts`
  declaration is inlined into the pages bundle, the client chunks and the CSR shell, so a declared source is in
  all three whether or not anything loads it. `public/` and the compiled CSS are read as authoritative.
- **A generated manifest that lists every public asset keeps every font it names** — a service-worker precache
  file is the usual one. That is a real reference, not a false positive, so the build reports it at `info`:
  read the `[font-prune] kept …` line before concluding the prune does nothing.
- Matching is by filename, including the percent-encoded spelling, so a `url()` survives however it is written.
- The phase is `assets`, between `csr` and `compress`. An api-only build (`web: false`) copies no `public/` and
  the phase finds nothing to do.

## The Build Pipeline — `pipeline` In `akan.config.ts`

Akan Cloud builds and deploys each app as `build` → `docker` → `deploy`, and `ota` and `desktop-ota` after them when asked. **An app's own stages go in
`apps/<app>/akan.config.ts` under `pipeline`; stages around every app go in the workspace root's
`akan.config.ts`**, typed `WorkspaceConfig`, under its own `pipeline` (`before`, `after`, `post`, `env`, `timeout`). Both are `import type`
objects (or `(ctx) => …`), and `akan pipeline dry-run | validate | plan` turns them into the plan Akan Cloud runs —
locally, running nothing.

```ts
const config: AppConfig = {
  pipeline: { stages: [{ use: "build" }, { name: "Test", sh: "bun run akan test web" }, { use: "docker" }, { use: "deploy" }] },
};
const config: WorkspaceConfig = {
  pipeline: { post: { failure: [{ name: "Notify", sh: "./scripts/notify.sh", secrets: ["DISCORD_WEBHOOK"] }] } },
};
```

- **A declared list is the whole pipeline.** Without `pipeline` an app runs the three actions; with it, write them
  — a list without `{ use: "deploy" }` never deploys. Each action appears at most once, in that order, and
  `docker` needs a `build` before it (the image is made from that build).
- **`{ use: "ota" }` ships the native web bundle over the air**, after `deploy` so its API is already up.
  It is opt-in, makes its own CSR build, and packs every native target with `native.updates` for iOS
  and Android — `targets` and `platforms` narrow it, and a target without `updates` is a plan error. Akan Cloud
  signs and publishes the packs; the plan never holds a key.
- **`{ use: "desktop-ota", platforms: [{ os: "macos", arch: "arm64" }] }` packs a desktop app's update** after `ota`,
  whatever `ota` does: one `akan pack-update --platform desktop` per target and entry, each on a host of that OS.
  `platforms` has no default; the executor signs and publishes as for `ota`.
- **A stage runs after the action before it.** Stages between two actions share a phase across apps, and a phase
  waits for every stage of the one before; `deploy` runs the apps one at a time in `after` order.
- **App stages stand on their own.** Never rely on what a root `before` stage left on disk: the root config never
  travels to a subspace, so an app built there runs its own stages only. Keep the files an app stage needs inside
  the app or its libs.
- **Secrets are named and write-only.** `akan upload-secret <NAME>` stores one per project (`--branch` for a
  branch-only value); a step lists it in `secrets` and reads `$NAME`. Anyone who can push to the repo can make a
  step print it — the GitHub Actions model — so push access is secret access.
- **`allowFailure` only means "this failure does not fail the run"**; how the run is reported is Akan Cloud's
  call. `env` and secret names may not be `CI`, `AKAN_CI_*` or shell names such as `PATH`, and every step gets
  `AKAN_CI_BRANCH`, `AKAN_CI_APP` and the rest of the build's facts.
- `akan pipeline` exits 0 with a plan, 1 with an envelope of errors, and 2 for anything else (no envelope). A lib
  config takes no `pipeline`; the root config takes no app or lib settings.
