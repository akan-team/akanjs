# Akan.js Architecture

How the `akanjs` package is laid out, which process runs what, and how a request travels through them.

The sections above the generated marker are kept by hand. A test checks that every class they name in backticks still
exists, so rename a class here when you rename it in the code. The facet layers and the message tables below the marker
are generated from the source by `bun run akan sync-architecture`, and the same test fails when they are stale. Akan
Studio's Framework view (`/_akan/studio?view=framework` under `akan start`) draws the same map, linked to the source.

## Processes

| Process | Runs | Started by | Owns |
| --- | --- | --- | --- |
| Dev host | `AkanAppHost` | `akan start` | file watching, the builder, restarting the gateway after a server change, relaying the builder's messages |
| Builder | `IncrementalBuilder` | `IncrementalBuilderHost`, in the dev host | bundles and CSS, route builds on demand, the Akan Graph and this map for Studio |
| Gateway | `AkanApp` | the dev host (`apps/<app>/main.ts`), or the container of a deployment with several replicas or a batch replica | the public port, proxying to the children, pubsub and live-change fan-out between them, health, metrics and logs |
| Child | `AkanServer` | `AkanApp`, one per replica | dependency injection, the API, websocket rooms, page rendering |
| RSC worker | `RscRenderer` | `RscWorker`, in the child | rendering route modules to a Flight stream |
| Hosted app | another app's `AkanApp`, solo | `HostedApp`, in a child whose option names it (`hostApps`), on the first request under its path | that app's own API, sockets and database, until `HostedApp` finds it idle and stops it |
| Browser tab | — | — | hydration, and in dev the updates `HmrWsHub` pushes over its socket |

A deployment has no dev host and no builder. With several replicas or a batch replica, the container runs the gateway,
and the gateway runs the children. With one replica and no batch replica, the default, `AkanApp` runs solo: one
`AkanServer` in the container's own process, with no gateway, binding the port and answering `/_akan/app/health`
itself, so step 1 below does not happen.

## A request, end to end

1. The gateway `AkanApp` answers `/_akan/app/health` itself and proxies every other request and websocket upgrade to a
   child, over a Unix socket or TCP.
2. The child `AkanServer` boots dependency injection through `DiLifecycle`, which resolves each module's database with
   `DatabaseResolver`, its services with `ServiceResolver` and its signals with `SignalResolver`. It then mounts its
   routes with `ApiRouter.buildRoutes`: endpoints under `/api`, the socket at `/api/ws`, the builtins under `/_akan`
   (`DevtoolsRouter` among them), and the pages from `WebRouter` last, as the catch-all.
3. An endpoint call reaches the handler `SignalResolver` mounted for it. The handler opens a `SignalContext`, whose
   `init()` reads the request and whose `exec()` runs the endpoint's guards, parses its arguments, and runs the signal,
   which calls its service.
4. A page request goes to `WebRouter`, which asks `RscWorker` for the route. `RscWorker` sends `render` to the RSC
   worker process, where `RscRenderer` streams the Flight payload back as `meta`, `chunk` and `end`. For a full page
   load `SsrFromRscRenderer` turns the stream into HTML; a client-side navigation takes the Flight stream itself.
5. A websocket message runs the same `SignalContext` path. A publish reaches the other children through the gateway:
   the child's `SolidPubSub` sends `pubsub.publish`, and `AkanApp` answers every subscribed child with
   `pubsub.deliver`.
6. A live list's read carries a cursor on the last change its server had heard, and the room's subscribe hands it back.
   `LiveChangeLog`, which every child that serves live rooms keeps in the bus's order, says whether a row of that room
   changed since; only then does the client read the list again.

In dev, a save reaches the tabs like this: the builder rebuilds and sends `pages-updated` or `css-updated`; the dev
host relays it to the gateway, which passes it to the child's `BuilderRpc`; the child's `DevHmrController` then
broadcasts an `HmrMessage` to the tabs.

## Native code, Bun built-ins and AoT

No core logic is rewritten below Bun. The HTTP server, SQLite, compression, JSON, hashing, crypto, Bun.Image and
the bundler are already native; what stays in TypeScript is object-graph work (DI, signal routing, serialization,
React rendering), and crossing the boundary costs more than that work. Measured on macOS arm64:

| Operation (Bun 1.4.4) | Time |
|---|---|
| JS call (Math.abs) | 0.9 ns |
| FFI call (libc `abs`) | 2.4 ns |
| Hydrate 1,000 rows in JS (field copy + Date) | 0.047 ms |
| Send the same 1,000 rows to native and back, doing no work | 0.440 ms |
| Brute-force int8 dot product, 100k × 384, JS | 25.9 ms |

- **Native code only for large compute that takes bytes and returns bytes or numbers**, such as an int8 distance
  kernel. A native addon brings back per-platform builds, which replacing sharp with Bun.Image removed.
- **WASM in the browser is left to apps and plugins, loaded on demand.** Browser code is DOM- and React-bound, and the
  default script policy already allows `'wasm-unsafe-eval'`.
- **A Bun built-in replaces a driver only if it covers what the adaptor uses** (Bun 1.5.0). Bun.SQL matches
  `postgres` at concurrency 1 and is 28% faster on a find by id at concurrency 32, but 52% slower on a statement with
  no parameters and has no custom type parser, so `postgres` stays. Bun.RedisClient uses 10–40% less CPU than
  `ioredis` but has no binary pub/sub or `multi()`, so `ioredis` stays.
- **AoT (`bun compile`) is not used** (Bun 1.5.0). On a server it cut the first SSR response from 295 to 81 ms and
  RSS after 2,000 requests from 428 to 218 MB, but throughput fell from 1,034 to 894 rps, and gateway mode, the RSC
  worker and cross-compiling do not work under it. The CLI would be a 246 MB executable per OS and architecture.
  An `"aot"` export condition gains nothing: `akanjs` already publishes TypeScript source (791 against 793 rps).

<!-- akan:framework-map:start -->
<!-- Generated from the framework source by `bun run akan sync-architecture`. Edit outside the markers. -->
<!-- Outside the markers, every backticked PascalCase name must be a framework class or channel. -->

## Facet layers

A facet loads values only from facets in lower layers. A type-only import loads nothing, so it may point anywhere.

| Layer | Facet | Loads values from | Imports only types from |
| --- | --- | --- | --- |
| 0 | `base` | — | — |
| 0 | `native` | — | — |
| 1 | `common` | `base` | — |
| 2 | `constant` | `base`, `common` | — |
| 2 | `dictionary` | `common` | `base`, `constant`, `document`, `signal` |
| 3 | `document` | `base`, `common`, `constant` | `service` |
| 3 | `fetch` | `base`, `common`, `constant` | `client`, `document`, `signal` |
| 4 | `client` | `base`, `common`, `constant`, `fetch` | `signal` |
| 4 | `service` | `base`, `common`, `constant`, `dictionary`, `document` | `signal` |
| 5 | `signal` | `base`, `common`, `constant`, `dictionary`, `document`, `fetch`, `service` | — |
| 5 | `store` | `base`, `client`, `common`, `constant`, `fetch` | `document`, `signal` |
| 6 | `webkit` | `base`, `client`, `common`, `fetch`, `signal`, `store` | — |
| 7 | `server` | `base`, `client`, `common`, `constant`, `dictionary`, `document`, `fetch`, `service`, `signal`, `store`, `webkit` | — |
| 7 | `ui` | `base`, `client`, `common`, `constant`, `fetch`, `store`, `webkit` | `document`, `signal` |
| 8 | `test` | `base`, `client`, `common`, `constant`, `fetch`, `server`, `service`, `store`, `ui` | `signal` |
| 9 | `@akanjs/devkit` | `base`, `client`, `common`, `dictionary`, `native`, `server`, `test` | — |

## Process messages

Each channel is a union of messages told apart by `type`. A sender writes the message's `type` literal; a handler
branches on it or relays it. Both are named by the class or top-level function they sit in. A dash means no site
was recognised.

### `AkanIpcMessage`: gateway ⇄ child

Declared in [service/ipcTypes.ts](service/ipcTypes.ts).

| Message | Sent by | Handled by |
| --- | --- | --- |
| `ready` | `ParentChannel` | `AkanApp`, `HostedApp` |
| `pubsub.publish` | `SolidPubSub` | `AkanApp` |
| `pubsub.deliver` | `GatewayRooms` | `SolidPubSub` |
| `pubsub.subscribe` | `SolidPubSub` | `AkanApp` |
| `pubsub.subscribed` | `GatewayRooms` | `SolidPubSub` |
| `pubsub.unsubscribe` | `SolidPubSub` | `AkanApp` |
| `pubsub.snapshot.request` | `GatewayRooms` | `SolidPubSub` |
| `pubsub.snapshot` | `SolidPubSub` | `AkanApp` |
| `live.change` | `SolidPubSub` | `AkanApp`, `SolidPubSub` |
| `live.mark` | `GatewayRooms`, `SolidPubSub` | `AkanApp`, `SolidPubSub` |
| `ws.revoke` | `SolidPubSub` | `AkanApp`, `SolidPubSub` |
| `pages.drop` | `SolidPubSub` | `AkanApp`, `SolidPubSub` |
| `live.models` | `SolidPubSub` | `AkanApp` |
| `queue.enqueued` | `SolidQueue` | `AkanApp` |
| `queue.wake` | `AkanApp` | `SolidQueue` |
| `health.ping` | `ChildSupervisor`, `HostedApp` | `ParentChannel` |
| `health.pong` | `ParentChannel` | `AkanApp`, `HostedApp` |
| `ws.opened` | — | — |
| `ws.closed` | — | — |
| `metrics.report` | `ServerMetrics` | `AkanApp` |
| `log.records` | `LogForwarder` | `AkanApp` |
| `log.level` | `ChildSupervisor`, `GatewayLogging` | `ParentChannel` |
| `leaving` | `AkanApp`, `HostedApp` | `ParentChannel` |
| `shutdown` | `ChildSupervisor`, `HostedApp` | `ParentChannel` |
| `file.resolve` | `NativeFile` | — |
| `file.resolved` | — | `NativeFile` |
| `secret.request` | `NativeSecret` | — |
| `secret.answer` | — | `NativeSecret` |
| `error` | — | `AkanApp`, `HostedApp` |

### `BuilderMessage`: dev host ⇄ builder, relayed to the child

Declared in [server/artifact/ipcTypes.ts](server/artifact/ipcTypes.ts).

| Message | Sent by | Handled by |
| --- | --- | --- |
| `build-route` | `BuilderRpc` | `AkanApp`, `BuilderRequestRelay`, `DevBackend`, `IncrementalBuilder` |
| `build-csr` | `BuilderRpc` | `AkanApp`, `BuilderRequestRelay`, `DevBackend`, `IncrementalBuilder` |
| `build-graph` | `BuilderRpc` | `AkanApp`, `BuilderRequestRelay`, `DevBackend`, `IncrementalBuilder` |
| `build-route-res` | `BuilderRequestRelay`, `IncrementalBuilder` | `AkanApp`, `AkanAppHost`, `BuilderRpc`, `IncrementalBuilderHost` |
| `build-csr-res` | `BuilderRequestRelay`, `CsrRegistry` | `AkanApp`, `AkanAppHost`, `BuilderRpc`, `IncrementalBuilderHost` |
| `build-graph-res` | `BuilderRequestRelay`, `IncrementalBuilder` | `AkanApp`, `AkanAppHost`, `BuilderRpc`, `IncrementalBuilderHost` |
| `builder-shutdown` | `IncrementalBuilderHost` | `IncrementalBuilder` |
| `builder-ready` | `BuilderBoot`, `BuilderChannel` | `AkanApp`, `BuilderRpc`, `IncrementalBuilderHost` |
| `backend-ready` | `ChildSupervisor` | `DevBackend` |
| `invalidate` | `prepareDevWatchBatch` | `AkanApp`, `AkanAppHost`, `BuilderRpc`, `DevBuilder`, `IncrementalBuilderHost` |
| `css-updated` | `BuildBatch`, `IncrementalBuilder` | `AkanApp`, `AkanAppHost`, `BuilderRpc`, `DevBuilder`, `IncrementalBuilderHost`, `shouldRelayRecycledFrontendState` |
| `pages-updated` | `BuildBatch`, `IncrementalBuilder` | `AkanApp`, `AkanAppHost`, `BuilderRpc`, `DevBuilder`, `DevMetadataRestart`, `IncrementalBuilderHost`, `shouldRelayRecycledFrontendState` |
| `csr-updated` | `BuildBatch`, `CsrRegistry` | `AkanApp`, `BuilderRpc`, `DevMetadataRestart`, `IncrementalBuilderHost` |
| `ssr-updated` | `BuildBatch`, `SsrRegistry` | `AkanApp`, `BuilderRpc`, `DevMetadataRestart`, `IncrementalBuilderHost` |
| `build-status` | `BuildBatch`, `BuilderBoot`, `DevBackend`, `DevHostChannel`, `sendBuildStatus` | `AkanApp`, `AkanAppHost`, `BuildBatchRunner`, `BuilderRpc`, `DevBackend`, `DevBuilder`, `IncrementalBuilderHost` |
| `builder-metrics` | `BuilderLanes` | `AkanAppHost`, `DevBuilder`, `IncrementalBuilderHost` |
| `boot-armed` | `BuilderBoot`, `IncrementalBuilder` | `AkanAppHost`, `IncrementalBuilderHost` |

### `InMsg`: server → RSC worker

Declared in [server/worker/rscWorker.tsx](server/worker/rscWorker.tsx).

| Message | Sent by | Handled by |
| --- | --- | --- |
| `init` | `RscHostReloads` | `RscRenderer` |
| `render` | `RscHostRequests` | `RscRenderer` |
| `cancel` | `RscHostRequests` | `RscRenderer` |
| `reload` | `RscHostReloads` | `RscRenderer` |
| `updateCssAssets` | `RscWorker` | `RscRenderer` |
| `invalidate-cache` | `createRscWorkerInvalidateCacheMessage` | `RscRenderer` |
| `log-level` | `RscWorker` | `RscRenderer` |
| `page-prompts` | `RscWorker` | `RscRenderer` |
| `page-prompt.run` | `RscWorker` | `RscRenderer` |
| `page-prompt.draw` | `RscWorker` | `RscRenderer` |
| `page-prompts.visible` | `RscWorker` | `RscRenderer` |
| `web-manifest` | `RscWorker` | `RscRenderer` |
| `public-routes` | `RscWorker` | `RscRenderer` |
| `liveness` | `RscWorkerWatch` | `RscRenderer` |
| `stop` | `RscWorkerProcess` | `RscRenderer` |

### `RscInMsg`: RSC worker → server

Declared in [server/web/rscWorkerHost.ts](server/web/rscWorkerHost.ts).

| Message | Sent by | Handled by |
| --- | --- | --- |
| `hello` | `RscRenderer`, `processExit.instance` | `RscWorker` |
| `ready` | `RscRenderer` | `RscWorker` |
| `alive` | `RscRenderer` | `RscWorker` |
| `reloaded` | `RscRenderer` | `RscWorker` |
| `meta` | `RscFlightStream`, `RscRenderHandler` | `RscWorker` |
| `theme` | `RscFlightStream` | `RscWorker` |
| `cache-state` | `RscFlightStream` | `RscWorker` |
| `chunk` | `RscFlightStream`, `RscRenderChannel` | `RscWorker` |
| `end` | `RscFlightStream`, `RscRenderHandler` | `RscWorker` |
| `redirect` | `RscRenderFallbacks` | `RscWorker` |
| `late-redirect` | `RscFlightStream` | `RscWorker` |
| `late-not-found` | `RscFlightStream` | `RscWorker` |
| `not-found` | `RscRenderFallbacks` | `RscWorker` |
| `metrics` | `RscRenderer` | `RscWorker` |
| `log.records` | `LogForwarder` | `RscWorker` |
| `render-error` | `RscFlightRenderer` | `RscWorker` |
| `page-prompts.result` | `RscRenderer` | `RscWorker` |
| `page-prompt.result` | `RscRenderer` | `RscWorker` |
| `page-prompt.draw.result` | `RscRenderer` | `RscWorker` |
| `page-prompts.visible.result` | `RscRenderer` | `RscWorker` |
| `web-manifest.result` | `RscRenderer` | `RscWorker` |
| `public-routes.result` | `RscRenderer` | `RscWorker` |
| `error` | `RscRenderChannel`, `RscRenderFallbacks`, `RscRenderer` | `RscWorker` |

### `HmrMessage`: dev server → browser tab

Declared in [server/hmrProtocol.ts](server/hmrProtocol.ts).

| Message | Sent by | Handled by |
| --- | --- | --- |
| `hello` | `ApiRouter` | `HmrClient` |
| `reload` | `DevHmrController` | `HmrClient` |
| `csr-update` | `DevHmrController` | `HmrClient` |
| `ssr-update` | `SsrUpdateQueue` | `HmrClient` |
| `rsc-refresh` | `DevHmrController` | `HmrClient` |
| `css-update` | `DevHmrController` | `HmrClient` |
| `sync-navigation` | — | `HmrClient`, `isSyncNavigationMessage` |
| `ok` | — | `HmrClient` |
| `build-status` | `devBuildStatusToHmrMessage` | `HmrClient` |
| `error` | `WebRouteContext` | `HmrClient` |
<!-- akan:framework-map:end -->
