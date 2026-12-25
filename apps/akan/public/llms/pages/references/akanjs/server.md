# akanjs/server

- Source: /references/akanjs/server
- Mirror: /llms/pages/references/akanjs/server.md
- Section: references
- Category: AkanJS Reference
- Priority: P0

## Headings

- akanjs/server (#akanjs-server)
- AkanApp (#AkanApp)
- AkanAppOptions (#AkanAppOptions)
- Operator Variables (#operator-variables)
- AkanServer Web Surfaces (#AkanServer-web-surfaces)
- AkanOption (#AkanOption)
- AkanResponse (#AkanResponse)
- WebProxy (#WebProxy)

## Content

### akanjs/server

`akanjs/server` is the server half of Akan: it starts the app, holds the server settings, and sees page loads before the router. Import it only from server files — `main.ts`, `lib/option.ts`, `srvkit/` and `script/`.

Words Used On This Page

Term

- gateway: The front process: it starts the replicas and relays HTTP and WebSocket traffic to them.

- replica: One server process that runs your modules. It takes traffic, runs batch work, or both.

- solo: A single replica running inside the `main.ts` process itself, with no gateway in front.

- RSC worker: A process that renders pages, one per serving replica. When it dies, the next renders again a page not yet begun.

- web proxy: A class that sees each page load before the router and can redirect, rewrite or answer it.

Exports

- AkanApp: Starts the app from `main.ts`: one process, or a gateway with replicas.

- AkanAppOptions: What `new AkanApp()` takes: replicas, port, route prefixes and which modules boot.

- AkanServer: One replica's server, generated into `server.ts`. It decides which web surfaces are served.

- AkanLib: Bundles one app's or lib's modules and option. Also generated into `server.ts`.

- AkanOption: The builder `lib/option.ts` exports: injected values, middleware, proxies, MCP and LLM settings.

- AkanResponse: Helpers a web proxy returns to continue, rewrite or redirect a request.

- WebProxy: The interface a web proxy class implements: one `use(request)` method.

- LocaleWebProxy, HostBasePathWebProxy: The two built-in proxies. Every app runs them before its own.

- migration: Declares a data migration in `script/migration/`, which `akan migrate` runs.

- outsideCall: Runs a call to another service and shows its time in the trace and in the metrics.

- Everything else: Build-artifact types and console, OAuth, sitemap and metrics helpers the framework and CLI use.

Where It Is Imported

File

- main.ts: Use the leaf path, which keeps the SSR renderer out of the gateway. — Example: `import { AkanApp } from "akanjs/server/akanApp";`

- server.ts: Generated; never edit it by hand. — Example: `import { AkanLib, AkanServer } from "akanjs/server";`

- lib/option.ts: One per app and one per lib. — Example: `import { AkanOption } from "akanjs/server";`

- srvkit/*.ts: Server-only helpers such as proxy classes. — Example: `import { AkanResponse, type WebProxy } from "akanjs/server";`

- script/migration/*.ts: One data migration per file. — Example: `import { migration } from "akanjs/server";`

### AkanApp

`AkanApp` is what `main.ts` starts. It decides how many server processes run, and keeps them running until the container stops.

A whole `main.ts`:

**apps/myapp/main.ts**

```ts
import { AkanApp } from "akanjs/server/akanApp";

const run = async () => {
  await new AkanApp("./server", { openapi: true }).start();
};
void run();
```

**Two call shapes.** `new AkanApp(serverPath?, options?)` or `new AkanApp(options)`. The server path defaults to `./server`, next to `main.ts`.

**`start()` boots everything.** In solo mode it loads `server.ts` in the same process; otherwise it spawns one child per replica.

One Process Or A Gateway

With one replica that takes traffic there is nothing to balance, so `AkanApp` runs it inside its own process. Anything else puts a gateway in front:

Setting

Solo

Gateway

- Default

  - AKAN_REPLICA=0,0,1: One replica that takes traffic and runs batch work. There is nothing to balance.

- Brings the gateway back

  - AKAN_REPLICA=0,0,2: Two or more replicas: the gateway spreads traffic across them.

  - AKAN_REPLICA=0,1,0: A batch-only replica never listens, so the gateway answers health checks.

  - new AkanApp({ replica }): Stating a replica layout in code asks for the gateway that serves it.

  - AKAN_SOLO=false: Forces the gateway even for one replica.

  - akan start: The dev server always runs the gateway.

runs this way

does not

What the gateway does:

Starts Replicas

Spawns each replica and restarts one that crashes, waiting 1s, 2s, 4s… up to 30s.

Relays Traffic

Forwards HTTP over a unix socket and WebSocket over a local port to each replica.

Reports Health

Collects each replica's metrics and answers for the whole tree.

Stops Cleanly

On SIGINT or SIGTERM it asks each replica to stop, then kills what is left after 30s.

**Solo answers the same routes.** A solo process serves `/_akan/app/health`, `/_akan/app/ready`, `/_akan/app/metrics` and `/_akan/app/statements` in the gateway's shape, so a probe reads one contract either way.

**The detail takes a token.** Outside `local`, health answers only `{ status }` and metrics 401 unless the caller sends `Authorization: Bearer $AKAN_STATUS_TOKEN`, which unlocks nothing else; the log stream token works too.

**Nothing restarts a solo process but your orchestrator.** Keep liveness and readiness probes on the container.

**Import `AkanApp` from `akanjs/server/akanApp`.** The `akanjs/server` barrel also loads `AkanServer` with the SSR renderer and the database driver, which the gateway never runs.

### AkanAppOptions

Every field is optional. With none, `AkanApp` runs one replica on port 8282, and each field can also come from the env named beside it; the option wins.

- replica (number | string, default "0,0,1", AKAN_REPLICA): Replica counts as `federation,batch,all`. Passing it here keeps the gateway on.

- serverPath (string, default "./server"): The server module each replica runs, resolved next to `main.ts`.

- runtimeDir (string, default local/apps/<app>/runtime, AKAN_RUNTIME_DIR): Replica sockets and rotating logs, under the workspace root's `local/` even when started inside the app. It is `./runtime` when `NODE_ENV=production`.

- port (number, default 8282, PORT): The port the app listens on. A replica calling itself uses it too.

- wsBasePort (number, default port + 10000, AKAN_WS_BASE_PORT): Replica `i` takes WebSocket traffic from the gateway on this port plus `i`.

- openapi (boolean, default false, AKAN_OPENAPI): Serves `/openapi.json`, a description of every endpoint.

- prefix (string, default "/api", AKAN_API_PREFIX): Where endpoints are mounted. CSR and mobile bundles follow `api.prefix` in `akan.config.ts`.

- websocketPrefix (string, default "/ws", AKAN_WS_PREFIX): Where the WebSocket upgrade sits, under `prefix`.

- modules (string[], AKAN_MODULES): Boot only these modules and the ones they reach. Empty boots every enabled module.

- enableModules (string[]): Mount these whatever their `enabled` or `operationMode` says. A signal test sets it with `configureSignalTest`.

- disableModules (string[], AKAN_DISABLE_MODULES): Boot everything except these and whatever reaches them. Applied after `modules`.

- disableLibs (string[], AKAN_DISABLE_LIBS): Leave out every module the named libs registered, and whatever reaches them.

- solo (boolean, AKAN_SOLO): Overrides the automatic solo or gateway choice. The env can turn solo off, never on.

Reading replica

`replica` is three counts separated by commas, one per role:

Position · role

- 1, federation: Takes traffic. Skips work declared `serverMode: "batch"`.

- 2, batch: Never listens. Skips work declared `serverMode: "federation"`.

- 3, all: Takes traffic and runs every kind of work.

Three replicas behind a gateway, all booting only the `article` module:

**apps/myapp/main.ts**

```ts
import { AkanApp, type AkanAppOptions } from "akanjs/server/akanApp";

const options: AkanAppOptions = {
  replica: "1,0,2",
  runtimeDir: "./runtime",
  modules: ["article"],
};

const run = async () => {
  await new AkanApp(options).start();
};
void run();
```

**`1,0,2` is three processes.** One `federation` replica and two `all` replicas, with the gateway in front.

**A bare number means federation.** `replica: 3` is `3,0,0`, so work declared `serverMode: "batch"` runs nowhere.

**Modules bring their dependencies.** `modules: ["article"]` also boots every service and signal that `article` injects, in every replica.

Selective Module Boot

`modules`, `disableModules` and `disableLibs` in depth.

What `openapi: true` serves at `/openapi.json`.

### Operator Variables

What an operator turns when a server is under load or in trouble. Each is read when the process starts, so a change needs a restart.

Connections And Limits

- AKAN_IDLE_TIMEOUT (0–255 seconds, default 120): Closes a connection on which nothing was sent this long, an open stream too. `0` never closes one.

- AKAN_WS_IDLE_TIMEOUT (0–255 seconds, default 120): Closes a WebSocket whose other end has not even answered a ping this long.

- AKAN_MAX_WEBSOCKETS (number): Most WebSockets a gateway holds at once. The next one gets 503.

- AKAN_MAX_WEBSOCKETS_PER_IP (number): The same for one address. The next one gets 429.

- AKAN_LIVE_ROOMS_PER_SOCKET (number | off, default 256): Most rooms one WebSocket may join. The next subscribe is refused with 429, as for the two below.

- AKAN_LIVE_ROOMS_PER_CALLER (number | off, default 2000): Most rooms one account, or one address without an account, may join on a server.

- AKAN_LIVE_ROOMS_PER_MODEL (number | off, default 50000): Most live rooms of one model that every write has to be tested against, on a server.

- AKAN_RATE_LIMIT (on | off | calls/seconds, default on, off in local): `off` lifts every endpoint budget. `300/60` is the budget of endpoints that declare none.

- AKAN_HTTP_COMPRESS (true | false, default true): `false` leaves compression to the proxy in front.

- AKAN_HSTS (string | off, default max-age=31536000): The `Strict-Transport-Security` header. `off` leaves it out.

Gateway And Shutdown

- AKAN_HEALTH_TIMEOUT_MS (number, default 5000): Restarts a replica that has not answered the gateway this long.

- AKAN_UPSTREAM_WAIT_MS (number, default 5000): How long a request waits for a replica to be ready before it gets 503.

- AKAN_CHILD_SHUTDOWN_WAIT_MS (number, default 30000): How long the gateway waits for its replicas to stop, their queue jobs included, before it kills them.

- AKAN_FATAL_UNHANDLED_REJECTION (0 | 1, default 0): `1` ends the process on an unhandled rejection. Otherwise it is only logged and reported.

Page Worker

The RSC worker of a replica. A replaced one finishes its renders first, unless it no longer answers.

- AKAN_RSC_WORKER_HUNG_SECONDS (number, default 60): Replaces a page worker that has answered nothing this long, such as one stuck in a loop. `0` never does.

- AKAN_RSC_WORKER_MAX_RSS_MB (number, default 55% of the container, AKAN_RSC_WORKER_MAX_RSS=512mb): Replaces a page worker at this memory. The default is shared by the workers of all replicas, 256 MB each at least.

- AKAN_RSC_WORKER_MAX_RENDER_COUNT (number): Replaces a page worker after this many renders.

- AKAN_RSC_WORKER_MAX_ROUTE_MODULES (number): Replaces a page worker once it has loaded this many route files.

- AKAN_RSC_WORKER_RECYCLE_GRACE_MS (number, default 5000): How long a busy worker over a limit goes on before its replacement starts.

- AKAN_SSR_WAIT_FOR_ALL_READY (0 | 1, default 0): `1` sends a page once all of it is rendered instead of streaming it.

Snapshots And The Ops Channel

- AKAN_OPS_PUBLIC_KEY (Ed25519 public key): Opens `/_akan/ops/*` for snapshots and migrations to calls signed with its private key. Unset, it is closed.

- AKAN_OPS_INSTANCE (string): Names this instance. Its folder of backups has the name, and it takes only a token made for it.

- AKAN_OPS_SNAPSHOT_DIR (string, default snapshots/ beside the database): Where snapshots are written.

- AKAN_OPS_SNAPSHOT_KEEP (number, default 2): How many snapshots stay in that folder.

- AKAN_OPS_SNAPSHOT_FILE_MODE (octal, default 600): The file mode of a snapshot.

- AKAN_BACKUP_SCHEDULE (cron): Has the server take a backup at these times, as `0 3 * * *`. Unset, it takes none by itself.

- AKAN_BACKUP_TARGET (folder | s3://<bucket>/<prefix>, default scheduled/ in the snapshot folder): Where those backups go, each server's into a folder of its own. The target has to be there already.

- AKAN_BACKUP_KEEP (number, default 7): How many of its own a server keeps there. `0` removes none.

- AKAN_BACKUP_HASH_MINUTES (number, default 10): How long a backup may read new uploads for their hashes. `0` lists them by size alone.

- AKAN_BACKUP_S3_ENDPOINT (https URL, default AWS, by the region): The service of the bucket, where that is not AWS.

- AKAN_BACKUP_S3_REGION (string, default auto): The bucket's region. AWS needs it.

- AKAN_BACKUP_S3_ACCESS_KEY_ID (string): The key of the bucket, with `AKAN_BACKUP_S3_SECRET_ACCESS_KEY`. It lists, writes, reads and deletes there.

- AKAN_BACKUP_RECIPIENT (age recipient): Encrypts each snapshot for this key. Without it a snapshot is refused outside `local`.

- AKAN_BACKUP_PLAINTEXT (0 | 1, default 0): `1` allows a snapshot that is not encrypted.

- AKAN_BACKUP_IDENTITY_FILE (string): The age identity file `bun main.js ops restore` decrypts with.

Logging Variables

Levels, formats, files and the log stream.

Page Cache

How long pages are kept, which ones, and how much memory they take.

Memory And Replicas

How much memory a container needs.

### AkanServer Web Surfaces

Besides its API, an app serves up to two web surfaces: SSR pages, and the CSR bundle the mobile app ships. The build decides which exist; at runtime you can only turn them off.

Setting

API — /api

SSR — RSC worker

CSR — /__csr

- At build — `akan.config.ts`

  - web: true: The default: pages, the mobile bundle and the API.

  - web: { csr: false }: No mobile bundle, so `/__csr` and `?csr=true` are gone. Not allowed with a `native` section.

  - web: false: An API-only build. Nothing under `page/` is served.

- At runtime — env

  - AKAN_CSR=false: Drops the CSR bundle for this deployment.

  - AKAN_SSR=false: Drops pages and the RSC worker, and CSR with them.

  - AKAN_SSR=false AKAN_CSR=true: Keeps CSR without SSR: every page path answers the built CSR document, and no RSC worker starts.

served

not served

To turn a surface off for one deployment, set the env:

**Terminal**

```bash
# api only, no RSC worker process
AKAN_SSR=false bun main.js

# web without the mobile SPA bundle
AKAN_CSR=false bun main.js

# the CSR document on every page path, no RSC worker process
AKAN_SSR=false AKAN_CSR=true bun main.js
```

**Runtime only narrows.** `false` or `0` turns a surface off, and a surface the build left out never comes back.

**The same from code.** `server.setWeb(true | false | { csr })` or `server.init({ web })` narrows the same way, before the server starts.

**Why turn SSR off.** SSR is the RSC renderer plus its own RSC worker process per replica; an API-only process runs neither.

**Dev ignores it.** `akan start` serves every surface, whatever `web` says.

Web Surfaces And Prefixes

Declaring `web` and `api` in `akan.config.ts`.

### AkanOption

`lib/option.ts` exports one `AkanOption`. It carries the server settings a lib or app owns, from injected values to MCP and LLM settings.

Method

- use(fn | object): Registers values a service reads with `use<T>()`. A function gets the env; a Promise is awaited.

- applyMiddleware(...classes): Adds signal middleware. `Logging` and `Timeout` are already registered.

- applyAdaptor(role, adaptor): Swaps a built-in adaptor role, such as `LlmAdaptorRole`, for your own class.

- applyWebProxy(...proxies): Adds web proxies, each as a class or `{ proxy, matcher }`.

- setMcp(option | fn): Settings for the MCP server at `/mcp`; `false` takes it off. Off on an edge server until `true` or `AKAN_MCP=true`.

- setAgentAccess(guards): Guards a caller must pass to spend the LLM key through the agent chat. Several are ANDed.

- setAgentRequestPolicy(fn): Sees each agent turn before the model and returns what is sent, or throws an `Err` to refuse it.

- setLlm(option | fn): The model the agent relay talks to: `apiKey`, `model`, `host` and more.

- transformEnv(fn): Rewrites the server env once, before any option, lib or `env(...)` injection reads it. `fn` gets a copy and returns the env to use; code that imports the env file itself still reads the original.

- setCrossSite(option): Extra origins a browser may send mutations and open the websocket from. `{ enabled: false }` turns the check off.

- setSessionRefresh(fn): Runs before a page or RSC navigation renders and returns `Set-Cookie` values, such as a renewed session. The render reads those cookies and the response carries them.

- setCsrHead(fn): With `AKAN_SSR=false AKAN_CSR=true`, names the `title`, `meta` tags and `canonical` link of the CSR document for a page request, so a link preview or crawler reads them without a render. That title stands while the address is open; any other page has its `.head()`'s. A `Response` answers instead, such as a 404.

- hostApps(option): Serves other built apps under `path`: each starts on its first request as its own process, gets `<path>/<name>/…` with that prefix removed, and stops once idle. `admit` runs before every request and socket.

- setErrorReporter(fn): Gets each server 5xx, failed job, render error, uncaught exception and unhandled rejection, and each browser report, once, after the response, as an `Error` with its request id: at most 600 a minute per process.

- setClientReport(setting?): Opens `/_akan/client-report` and has pages send the errors their browser hit to `setErrorReporter`, each with a signed id the server gave that page. A native app's page asks the route for its first, and a page whose id is too old is answered with the next. Off unless set.

A typical app option:

**apps/myapp/lib/option.ts**

```ts
import { AkanOption } from "akanjs/server";
import type { LlmOption } from "akanjs/service";

import {
  AuditMiddleware,
  LegacyPageRedirect,
  PartnerApi,
  type PartnerApiOptions,
  SignedIn,
} from "../srvkit";
import type { LibOptions } from "./srv";

export type ModulesOptions = LibOptions & {
  partner?: PartnerApiOptions;
  llm?: LlmOption;
};

export const option = new AkanOption<ModulesOptions>()
  .use((options) => ({ partnerApi: new PartnerApi(options.partner) }))
  .applyMiddleware(AuditMiddleware)
  .applyWebProxy(LegacyPageRedirect)
  .setMcp({ instructions: "Domain tools for the myapp app." })
  .setLlm((options) => options.llm ?? {})
  .setAgentAccess(SignedIn);
```

**The type parameter is the env.** `AkanOption<ModulesOptions>` types what every function form receives, so keys and secrets come from the app's server env.

**`use` is for constructor-style clients.** An `adapt()` adaptor registers itself, so never list one here.

When Several Libs Set It

Every lib's option is read in mount order, and the app's comes last:

When several libs set it

- use: Keys must be unique across all libs. `llmOption` is reserved.

- applyMiddleware: One per `refName`; the later registration wins.

- applyAdaptor: The last override of a role wins.

- applyWebProxy: All run: the two built-ins first, then each lib's in order.

- setMcp: Merged field by field; the app's values win, but `excludeSignals` and `excludeEndpoints` add up and `shelves` merge by name.

- setLlm: Merged field by field, so a lib may name the host and the app the key.

- setAgentAccess, setAgentRequestPolicy: The last call wins; `null` clears what a lib set.

- setCrossSite: The last call wins.

- setSessionRefresh: The last call wins; `null` clears what a lib set.

- setCsrHead: The last call wins; `null` clears what a lib set.

- hostApps: Every call adds a path; two calls naming one path refuse to boot.

- setErrorReporter, setClientReport: The last call wins; `null` clears a lib's reporter and `false` turns a lib's reports off.

- transformEnv: All run, the libs' in mount order and the app's last; each gets what the one before returned.

**Without `setAgentAccess`, the agent chat refuses every call.** No guard means nobody may spend the LLM key; name the guard your app already uses, such as `SignedIn`.

- MCP Server — Turning `/mcp` on and off, and what `setMcp` configures.

- Agent Chat — Mounting the chat, then `setLlm` and `setAgentAccess`.

- Report Errors — Sending errors to a reporting service with `setErrorReporter` and `setClientReport`.

- Middleware And Web Proxies — Writing the classes `applyMiddleware` and `applyWebProxy` take.

### AkanResponse

`AkanResponse` builds what a web proxy's `use()` returns. Each helper says whether the request goes on, moves to another URL, or ends here.

Helper

What happens

- AkanResponse.next({ request: { headers } }) — Goes on to the next proxy and the page, carrying the headers you set.

- AkanResponse.next({ response: { headers } }) — Goes on, and puts these headers on the answer. `rewrite` takes them too.

- AkanResponse.rewrite(url, { request?, response? }) — Goes on with a new URL. The browser's address bar keeps the old one.

- AkanResponse.redirect(url, status = 307) — Returns a redirect `Response`. Later proxies and the page do not run.

A proxy that uses all three:

**apps/myapp/srvkit/docsRoutingProxy.ts**

```ts
import { AkanResponse, type WebProxy } from "akanjs/server";

export class DocsRoutingProxy implements WebProxy {
  static readonly refName = "DocsRoutingProxy";

  use(request: Bun.BunRequest) {
    const url = new URL(request.url);
    const [, lang, section] = url.pathname.split("/");
    if (section === "old-docs") {
      return AkanResponse.redirect(new URL(`/${lang}/docs`, url), 308);
    }
    if (section === "help") {
      return AkanResponse.rewrite(new URL(`/${lang}/docs/intro`, url));
    }
    const headers = new Headers(request.headers);
    headers.set("x-docs-section", section ?? "");
    return AkanResponse.next({ request: { headers } });
  }
}
```

**Headers you pass replace the originals.** Start from `new Headers(request.headers)`; pass none and the originals go on unchanged.

**Response headers replace the page's own.** `Set-Cookie` and `Vary` are added instead. An answer that sets a cookie becomes `private, no-store` unless you name its `Cache-Control`, so no shared cache hands one visitor's cookie to another. Pages opened inside the app do not pass a proxy.

**A language a proxy picks is kept with** `LangChoice.cookieLine(lang)` from `akanjs/common`, the `Set-Cookie` value `router.setLang` and `router.keepLang` write in the browser.

**A rewrite keeps the request.** The method, the body and the route `params` carry over; only the URL changes.

**`redirect` is a plain `Response`.** Returning any `Response` ends the chain the same way.

**A client-side navigation gets none of it.** A `<Link>` to `/en/help` renders `/en/help` itself, neither redirected nor rewritten, so link to the page the proxy would have chosen.

### WebProxy

A `WebProxy` is a class with one `use(request)` method. It sees every page load before the router, so it suits redirects, host-based routing and headers a page reads. A client-side navigation, a `<Link>` click or `router.push`, is not a page load and never reaches it.

A proxy that closes the shop pages during maintenance:

**apps/myapp/srvkit/maintenanceProxy.ts**

```ts
import type { WebProxy } from "akanjs/server";

export class MaintenanceProxy implements WebProxy {
  static readonly refName = "MaintenanceProxy";

  use() {
    if (process.env.SHOP_MAINTENANCE !== "1") return;
    return new Response("Shop is under maintenance", { status: 503 });
  }
}
```

Register it in `lib/option.ts`, narrowed to the shop pages with a matcher:

**apps/myapp/lib/option.ts**

```ts
import { AkanOption } from "akanjs/server";

import { MaintenanceProxy } from "../srvkit";
import type { LibOptions } from "./srv";

export type ModulesOptions = LibOptions;

export const option = new AkanOption<ModulesOptions>().applyWebProxy({
  proxy: MaintenanceProxy,
  matcher: /^\/[a-z]{2}\/shop(\/|$)/,
});
```

**A client-side navigation into the shop still opens it.** The proxy answers page loads, so a visitor already in the app reaches the shop through a `<Link>`. Block content with guards on the endpoints it reads, and require sign-in with `.guard(() => signedIn())` on the section's `_layout.tsx`; both apply to a client-side navigation too.

**Page loads only.** Endpoints under the API prefix, the WebSocket, `/_akan/*` and client-side navigations, which load from `/__rsc`, never reach a proxy. A navigation still gets the built-in locale and basePath handling.

**Built-ins run first.** `LocaleWebProxy` and `HostBasePathWebProxy` run before yours, so the path you see already starts with a locale.

**Each proxy sees the previous one's request.** Proxies run in registration order, and the headers or URL one sets are what the next one reads.

**`static refName` is required.** It names the proxy, and the class type demands it.

What use() Returns

Return value

What happens

- undefined: Passes the request on unchanged.

- Response: Answers right away. Later proxies and the page do not run.

- AkanResponse.next, AkanResponse.rewrite: Goes on with new headers or a new URL, as the AkanResponse section shows.

Matchers

What it matches

- (omitted): Page paths only: skips `/__csr`, `/_akan/*` and paths with a file extension.

- "/ko/shop": That path and everything under it.

- /^\/[a-z]{2}\/shop/: A `RegExp`, tested against the pathname.

- (request) => boolean: Your own test on the whole request.

Built-In Proxies

- LocaleWebProxy: Redirects a path with no locale to `/<locale>/…` (307) and sets `x-locale` and `x-path`.

- HostBasePathWebProxy: Maps the host to a basePath from `routes` in `akan.config.ts` and rewrites into it.

Types

Type

- WebProxy: The interface. `use(request)` returns a `WebProxyReturn`, sync or async.

- WebProxyCls: A proxy class: constructed with no arguments, with a `static refName`.

- WebProxyRegistration: What `applyWebProxy` takes: a class, or `{ proxy, matcher? }`.

- WebProxyMatcher: A path prefix `string`, a `RegExp`, or `(request) => boolean`.

- WebProxyReturn: `Response`, a `WebProxyResult`, or `undefined`.

- WebProxyResult, WebProxyNextInit: What `next` and `rewrite` return, and the `{ request: { headers } }` they take.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Respect server/client subpath boundaries when importing Akan APIs.

