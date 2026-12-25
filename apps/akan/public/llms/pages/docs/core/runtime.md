# Akan Runtime

- Source: /docs/core/runtime
- Mirror: /llms/pages/docs/core/runtime.md
- Section: docs
- Category: Core Concepts
- Priority: P0

## Headings

- Akan Runtime (#akan-runtime)
- Identity And Environment (#env-identity)
- Database Variables (#env-database)
- Secret Variables (#env-secrets)
- Text Search Variables (#env-search)
- Logging Variables (#env-logging)
- getEnv() (#get-env)
- OpenAPI JSON (#openapi-json)
- Selective Module Boot (#module-selection)
- Health, Metrics, Logs (#health-metrics-logs)
- Memory And Replicas (#memory)
- Hosted Apps (#hosted-apps)

## Content

### Akan Runtime

Akan applications run on a Bun-based runtime that connects app code, generated artifacts, server routes, and pages. The app entry point (main.ts) starts the runtime, and Akan handles the server shape behind it.

**apps/myapp/main.ts**

```ts
import { AkanApp } from "akanjs/server/akanApp";

const run = async () => {
  await new AkanApp().start();
};
void run();
```

When Akan App starts, Akan Server prepares everything the app can serve. In practice, the runtime exposes four kinds of work.

Internal API (Queue, Timer, etc.): internal work that runs without a browser request.

API (HTTP, WebSocket): public communication for data requests and realtime updates.

SSR Pages (Web): web pages rendered by the server and sent to the browser.

CSR Page (Android, iOS): client-rendered pages used by native targets.

Runtime overview

App code runs in the Akan App, which runs the Akan Server, and the server exposes an internal API for queues and timers, an HTTP and WebSocket API, SSR pages for the web and CSR pages for Android and iOS.

AKAN_REPLICA sets how many server processes each role gets; the default everywhere is 0,0,1, one all server and nothing else. With a single traffic replica there is nothing to balance, so Akan App runs that server inside its own process instead of spawning and proxying to it: one process in the container, and no proxy hop per request.

all: runs both federation and batch behavior in one server process. This is the default, and the shape almost every deployment ships.

federation: serves browser traffic such as pages, API calls, and WebSocket connections.

batch: runs background work such as queues, timers, and scheduled jobs.

Default: one process, no gateway

The browser reaches one process in the container where Akan App and Akan Server run together, serving pages, API and WebSocket and running queues, timers and jobs; a separate RSC worker process exists only for web.

Five things bring the gateway back: two or more replicas, a batch-only replica that never listens, AKAN_SOLO=false, passing replica to new AkanApp(...), and akan start. Then Akan App spawns the servers and load-balances browser traffic across the ready federation and all processes.

Replica and server modes

The browser reaches the Akan App acting as gateway and load balancer inside the container; it spreads traffic over three federation servers for pages, API and WebSocket, and runs a batch server for queues, timers and jobs.

A single Akan App has built-in clustering. You can run multiple server replicas and let Akan App distribute traffic, without setting up separate local load-balancing tools such as nginx, docker compose, or pm2.

### Identity And Environment

The root .env file decides which organization, domain, environment, operation mode, and log level the app uses while it runs. Most projects keep these values stable, but changing them lets the same app behave like a local, debug, develop, or production-like service.

**.env**

```bash
AKAN_PUBLIC_REPO_NAME=myorg
AKAN_PUBLIC_SERVE_DOMAIN="mydomain.com"
AKAN_PUBLIC_ENV=local
AKAN_PUBLIC_OPERATION_MODE=local
AKAN_PUBLIC_LOG_LEVEL=debug
AKAN_SEARCH_ENABLED=1
AKAN_SEARCH_TOKENIZER="unicode61 remove_diacritics 2"
```

Environment variables prefixed with AKAN_PUBLIC_ are public. They can be read by browser code, so never store secrets, private tokens, or credentials in them.

Four of those names answer who this app is and where it runs, and the first two are required:

- AKAN_PUBLIC_REPO_NAME (string): Organization or repository namespace, usually fixed for the life of the project.

  - required

- AKAN_PUBLIC_SERVE_DOMAIN (string): The domain the app builds links, callbacks, and domain-based routes from.

- AKAN_PUBLIC_ENV (local | debug | develop | main | testing, default debug): Which data set the app runs against, from local test data up to production-like main.

- AKAN_PUBLIC_OPERATION_MODE (local | edge | cloud | module, default local when ENV=local, else cloud): Where clients connect: local runtime, cloud, or edge paths; module is only in the type.

In practice you move two of them together. Build a feature with ENV=local and OPERATION_MODE=local, switch ENV to debug or develop when you need shared data or shared services, and deploy with ENV=main against whichever operation mode the cluster serves:

**.env**

```bash
# Build a feature locally
AKAN_PUBLIC_ENV=local
AKAN_PUBLIC_OPERATION_MODE=local
AKAN_PUBLIC_LOG_LEVEL=debug

# Reproduce with shared test data
AKAN_PUBLIC_ENV=debug
AKAN_PUBLIC_OPERATION_MODE=local
AKAN_PUBLIC_LOG_LEVEL=debug

# Deploy production to a cloud server
AKAN_PUBLIC_ENV=main
AKAN_PUBLIC_OPERATION_MODE=cloud
AKAN_PUBLIC_LOG_LEVEL=info

# Deploy production to an edge server
AKAN_PUBLIC_ENV=main
AKAN_PUBLIC_OPERATION_MODE=edge
AKAN_PUBLIC_LOG_LEVEL=info
```

Two more narrow who reaches the server, for one only its own computer calls, such as the server a desktop app carries:

- AKAN_LISTEN_HOST (string, default every interface): The one address the server binds, such as 127.0.0.1.

- AKAN_ALLOWED_HOSTS (host:port, …): The Host headers it answers; any other request, socket upgrade and preflight included, gets 403. Unset, a dev server answers localhost, IP addresses and the app's own hosts, and a deployed one every Host; set, the list replaces either.

A server that renders pages calls itself at localhost:<PORT>, so list that in AKAN_ALLOWED_HOSTS too, and keep AKAN_LISTEN_HOST on an address localhost reaches.

Dev routes (devtools, Studio, /_akan/hmr, the ssr-dev and csr-dev module registries, /__rsc/manifest) answer only localhost, IP addresses, the app's own hosts and AKAN_ALLOWED_HOSTS names, even on a server that answers every Host. Devtools opens in a local dev runtime; one more setting opens it elsewhere:

- AKAN_DEVTOOLS (true | false, default local dev runtime only): false closes devtools and Studio everywhere. true opens them outside a local runtime to a caller that sends AKAN_LOG_DEBUG_HEADER, set to at least 32 characters, as x-akan-debug or in the form a browser is shown.

One more decides whose forwarded headers name the caller. Unset or *, that is X-Real-IP, else the leftmost X-Forwarded-For entry. Given a list, X-Forwarded-For is walked from the nearest hop past every trusted proxy instead, X-Real-IP counting only without it. List your load balancer's and ingress's own addresses, or a CIDR holding only them:

- AKAN_TRUSTED_PROXIES (CIDR, … | private | none | *, default private ranges): Proxies besides loopback whose headers are believed; a list replaces the private ranges. Any other peer's forwarded host, scheme and port are dropped. private lets any pod in them name any caller, so pair it with a NetworkPolicy admitting only the ingress.

- AKAN_PREFIX_ADOPT (trusted-proxies, default unset): trusted-proxies takes x-forwarded-prefix as the path the app is served under, from a peer AKAN_TRUSTED_PROXIES names by address, CIDR or private. That proxy must overwrite or strip the header. An Akan host needs none of this.

- AKAN_TRACE_ADOPT (trusted-proxies, default unset): trusted-proxies takes an incoming traceparent or x-request-id as the request's id, from a peer AKAN_TRUSTED_PROXIES names by address, CIDR or private; unset, it is only a link. That proxy must overwrite or strip both headers.

- HTTP_PROXY / HTTPS_PROXY (URL, default unset): Sends the server's own fetches, remote images too, by name through this proxy, which has to refuse private addresses.

### Database Variables

Which database mode a deployment runs and where its data lives are the deployment's to say. These variables win over the same values in `env.server.ts`, so one image can serve several deployments:

- AKAN_DATABASE_MODE (single | multiple | cluster, default the first declared mode): One of `database.modes`; a deployment of a build that declares several must set it.

- AKAN_SQLITE_DIR (string, default /workspace/sqlite in the image): The folder for any SQLite file no path names: the database, and `single`'s cache and queue file.

- SQLITE_DATABASE_PATH (string): Moves the database file alone, in `single` and `multiple`; it wins over `AKAN_SQLITE_DIR`.

- AKAN_SOLID_DB_PATH (string): The SQLite file where `single` keeps its cache, queue and pubsub.

- POSTGRES_URL (string): The `cluster` database (alias `POSTGRES_URI`), with pool size and SSL in its query string.

- POSTGRES_HOST (string, default localhost): The URL in parts, with `POSTGRES_PORT`, `POSTGRES_DATABASE`, `POSTGRES_USER`, `POSTGRES_PASSWORD`.

- POSTGRES_INSIGHT_URL (string): Logs the SQL console in on `cluster`, as a role that may read base columns only.

- REDIS_URI (string): The one Redis every instance of `multiple` or `cluster` shares; `rediss://` turns on TLS.

  - required outside local

- AKAN_STORAGE_SHARED (true | 1): Every instance mounts one upload volume; disk uploads in `multiple` and `cluster` need it.

An app that declares `database: { modes: ["single", "cluster"] }` ships one image that serves both of these:

**.env**

```bash
# An edge site: one container, its SQLite files on a volume
AKAN_PUBLIC_OPERATION_MODE=edge
AKAN_DATABASE_MODE=single
AKAN_SQLITE_DIR=/data

# The same image on a cloud cluster
AKAN_PUBLIC_OPERATION_MODE=cloud
AKAN_DATABASE_MODE=cluster
POSTGRES_URL=postgres://app:…@db.internal:5432/app?max=20&ssl=require
REDIS_URI=redis://redis.internal:6379
```

**Only local development may skip `REDIS_URI`.** A developer machine falls back to localhost, or to `REDIS_HOST` when `akan start` runs against a shared environment.

**A PgBouncer in transaction mode needs no setting;** the server notices it at boot. Pool size and SSL go in the query string of `POSTGRES_URL`.

**Uploads need storage every instance reads.** A deployed `multiple` or `cluster` app keeps them in object storage, or on one volume every instance mounts with `AKAN_STORAGE_SHARED=true`. Outside development, an upload to a disk only one instance reads is refused.

### Secret Variables

`akan build` puts no secret value of `env/env.server.<env>.ts` into the built server. A string under a secret-named key (password, secret, token, apiKey, privateKey, …) or a URL carrying a password is read at start from a variable named after its key path. `akan secret-env <app>` lists an environment's variables and writes them as a Kubernetes Secret or a dotenv file.

- <KEY>__<KEY> (string): A secret's key path, each key in upper snake case joined with `__`: `security.sso.google.clientSecret` is `SECURITY__SSO__GOOGLE__CLIENT_SECRET`. An array holding a secret is one variable holding JSON.

- JWT_SECRET (string): `security.jwtSecret`. `database.postgres.url`, `.password` and `.insightUrl` likewise keep `POSTGRES_URL`, `POSTGRES_PASSWORD` and `POSTGRES_INSIGHT_URL`.

- AKAN_ENV_NAMES (string, default written by the build): The names the built server reads, in `akan.env.json` and the Dockerfile. A server with one of them unset or empty does not start: it exits with `secretEnvMissing`, naming each one and `akan secret-env <app> --env <env>`.

**Set these before running an image built with 3.3.0.** On Kubernetes, apply the Secret `akan secret-env --out` writes and name it in the container's `envFrom`. Earlier images still hold the values, so rotate them once the new ones are live. `akan start`, `akan test`, `--profile` builds and desktop and mobile builds read the env file as written.

### Text Search Variables

Full-text search is on unless you switch it off, and both of its variables are deployment-wide decisions rather than per-process ones, so give every process in one deployment the same pair.

- AKAN_SEARCH_ENABLED (0 | 1 | false | true, default unset means on): Turns the full-text index off, reversibly.

- AKAN_SEARCH_TOKENIZER (string, default unicode61 remove_diacritics 2): fts5 tokenizer (Postgres: unicode61 or trigram); `database.search.tokenizer` in env.server.ts wins.

Changing the tokenizer rebuilds the index from the mirror on the next boot. Of processes restarted at once, the first rebuilds and the rest wait for it; on SQLite a process waits up to five minutes, so stagger the restart when a rebuild takes longer.

### Logging Variables

The level ladder is trace, verbose, debug, info, warn, error, and three destinations read it independently: the container's stdout, the rotating log file, and any sink the app registered. Everything else here decides how much structure travels with a record and who is allowed to ask for more.

- AKAN_PUBLIC_LOG_LEVEL (trace | verbose | debug | info | warn | error, default info): How much runtime output the console carries; the deprecated log means info.

- AKAN_LOG_STDOUT_LEVEL (trace | verbose | debug | info | warn | error, default AKAN_PUBLIC_LOG_LEVEL): What goes to the container's stdout, in either format; info is the production pick.

- AKAN_LOG_FILE_LEVEL (trace | verbose | debug | info | warn | error, default trace): How much structured Logger output goes to files, independent of the console level.

- AKAN_LOG_FORMAT (text | ndjson | ndjson-only, default text): text for people; ndjson makes stdout one JSON record per line, ndjson-only the file too.

- AKAN_LOG_TO_FILE (0 | 1, default 1): Writes gateway and child logs to runtime/logs; off in the production image.

- AKAN_LOG_DIR (string, default runtime/logs): Where file logging writes, when the default directory is not where the volume is mounted.

- AKAN_LOG_MAX_SIZE_MB (number, default 50): Create the next sequence file when a process log reaches this size.

- AKAN_LOG_MAX_FILES (number, default 100): Keep this many rotated files per process key, such as gateway or child-0.

- AKAN_LOG_FILE_MODE (octal, default 600): The file mode of each log file; 640 lets a log collector's group read it.

- AKAN_LOG_CONTEXT (0 | 1, default 1): Tags each call's records with traceId, endpoint and origin; independent of AKAN_TRACE.

- AKAN_LOG_STREAM (0 | 1, default 0): 1 forwards child records to the gateway always, not only while akan logs or .tail listens.

- AKAN_LOG_STREAM_TOKEN (string, default unset — route absent): Mounts GET /_akan/app/logs (SSE) for this bearer, which also unlocks health detail and metrics; whitespace keeps it off.

- AKAN_STATUS_TOKEN (string, default unset — detail in local only): The bearer that unlocks health detail and metrics and nothing else; give this one to a scraper or monitor.

- AKAN_LOG_CANONICAL (0 | 1 | all | slow, default 0): One record per call at its end; 1 or all logs every call, slow only failed or slow ones.

- AKAN_LOG_FLIGHT (0 | 1, default 0): Buffers each call's last 64 sub-level records; promotes them if it failed or ran slow.

- AKAN_LOG_FLIGHT_MS (number, default 1000): A call at least this long is slow, for the flight recorder and the slow canonical mode.

- AKAN_LOG_FLIGHT_MAX (number, default 65536): Caps the records the process holds at once; a call past the cap runs unrecorded.

- AKAN_LOG_SLOW_STATEMENT_MS (number | off, default 200): A SQL statement whose wait and run reach this writes one SlowStatement warning, once a minute per statement; off or 0 turns it off.

- AKAN_QUERY_PLAN_IGNORE (fingerprints | all, default unset — every statement checked): Local dev and signal tests: comma-separated fingerprints the query-plan check skips; all turns it off.

- AKAN_LOG_BUFFER (number, default 2000): How many records the in-memory hub keeps for akan logs and the SSE stream to replay.

- AKAN_LOG_BUFFER_MB (number, default 4): The same buffer's byte ceiling; whichever limit is reached first applies.

- AKAN_LOG_DEBUG_HEADER (string, default unset — local only): The secret x-akan-debug must carry outside local to log that one request at trace and answer it with Server-Timing. With AKAN_DEVTOOLS=true it also opens devtools and Studio, when it has at least 32 characters.

- AKAN_CLIENT_REPORT_KEY (string, default unset — made at start): A secret of at least 32 characters that signs the id a page view carries for option.setClientReport. Set the same value on every gateway or pod so each takes the others' ids.

The ring the gateway (or the solo replica) keeps for akan logs --replay and .trace holds AKAN_LOG_BUFFER records or AKAN_LOG_BUFFER_MB, 2,000 or 4 MB by default, whichever fills first, and the older record goes first.

### getEnv()

getEnv() is the runtime helper that turns .env values into the information your app actually uses. Instead of hand-writing API URLs or WebSocket URLs, app code can read the prepared values from getEnv().

**Using getEnv()**

```ts
import { getEnv } from "akanjs/base";

const env = getEnv();

env.clientHttpUri; // app URL
env.serverHttpUri; // API URL
env.serverWsUri;   // WebSocket URL
```

Local mode

When OPERATION_MODE is local, getEnv() points the browser and API client to your local Akan runtime, usually localhost:8282.

**local**

```bash
AKAN_PUBLIC_OPERATION_MODE=local
clientHttpUri=http://localhost:8282
serverHttpUri=http://localhost:8282/api
serverWsUri=ws://localhost:8282
```

Cloud / edge mode

When OPERATION_MODE is cloud or edge, getEnv() builds service URLs from the app name, environment, and serve domain.

**cloud / edge**

```bash
AKAN_PUBLIC_APP_NAME=myapp
AKAN_PUBLIC_ENV=main
AKAN_PUBLIC_SERVE_DOMAIN=akanjs.com

serverHttpUri=https://myapp-main.mydomain.com/api
serverWsUri=wss://myapp-main.mydomain.com
```

Use getEnv() when application code needs runtime addresses or environment identity. It keeps URL decisions in one place and makes local, cloud, and edge modes easier to switch.

### OpenAPI JSON

Akan can expose the HTTP query and mutation surface declared in signal files as an OpenAPI 3.1 document. This is useful when you want to connect Swagger, Redoc, external clients, or SDK generation tools to the same API shape Akan already uses.

**apps/myapp/main.ts**

```ts
import { AkanApp } from "akanjs/server/akanApp";

const run = async () => {
  await new AkanApp("./server", { openapi: true }).start();
};
void run();
```

The document is at the root of the app, beside the API prefix: localhost:8282/openapi.json in local mode.

**Read the OpenAPI document**

```bash
curl http://localhost:8282/openapi.json
```

It names the address you read it at, such as `https://myapp.com/api`, so a client made from it needs no base URL. Where a proxy does not pass on the host and the scheme, or the app does not declare the domain, it says `./api`, and some generators then need the address by hand.

A query argument declared `Any`, such as the `args` of a root list, is one string of JSON text: `JSON.stringify(value)`.

A model that a request and an answer describe differently appears twice, the request's as `<Name>Request`.

App option

Use this when the app should always expose OpenAPI JSON in that entry point.

Environment variable

Use this when deployment or local scripts should decide whether the endpoint is available.

Server option

Use this when you start AkanServer directly instead of going through AkanApp.

OpenAPI JSON is opt-in. Enable it only for environments where exposing API structure is acceptable, because it describes routes, request fields, response schemas, and guard metadata.

### Selective Module Boot

An app mounts every module its libraries declare. The modules option narrows that: name the modules a process serves and Akan boots only those and their dependencies. A module left out has no service, signal, route or scheduled job, so one codebase can run as small processes, such as a batch worker with only its own domain.

**apps/myapp/main.ts**

```ts
import { AkanApp } from "akanjs/server/akanApp";

const run = async () => {
  await new AkanApp("./server", { modules: ["article"] }).start();
};
void run();
```

Dependencies are followed for you, so you list entry points instead of the whole graph. A named module pulls in every service and signal it injects, and every model its cascade removes or its relation fields point to.

disableModules and disableLibs work from the other end: mount everything except what you name and whatever reaches it. disableLibs takes a library's name and stands for every module it registers. Both are accepted wherever modules is, and as AKAN_DISABLE_MODULES and AKAN_DISABLE_LIBS in the environment. A module named in both modules and an exclusion is left out.

**apps/myapp/main.ts**

```ts
import { AkanApp } from "akanjs/server/akanApp";

const run = async () => {
  await new AkanApp("./server", { disableLibs: ["social"], disableModules: ["legacyImport"] }).start();
};
void run();
```

App option

Use this when the entry point itself decides which modules the process serves. Every replica it spawns gets the same selection.

Environment variable

Use this when deployment decides the split, so one image can run as different processes without a second entry point.

Server option

Use this when you start AkanServer directly instead of going through AkanApp.

Selection narrows the enabled set rather than replacing it, so it never turns on a module whose service is disabled. A module that reaches a disabled one goes with it. Endpoints of a module left out do not exist, so a client that calls one gets a 404.

### Health, Metrics, Logs

Akan runtime exposes simple ways to check whether the app is alive, how busy it is, and what it is doing. In local development, these are mostly useful when a page does not load or a background job seems stuck.

Health

Use this to check whether the server processes are running and ready. A solo replica answers it itself, in the same shape the gateway uses, so a probe reads one contract either way. Outside local, a caller without the AKAN_STATUS_TOKEN (or log stream token) bearer gets only { status }.

**health**

```bash
curl -H "Authorization: Bearer $AKAN_STATUS_TOKEN" http://localhost:8282/_akan/app/health
```

Metrics

Use this to see runtime counts such as active requests, WebSocket connections, rooms, and process metrics. Outside local it answers 401 without the same bearer.

**metrics**

```bash
curl -H "Authorization: Bearer $AKAN_STATUS_TOKEN" http://localhost:8282/_akan/app/metrics
```

Logs

Use AKAN_PUBLIC_LOG_LEVEL to choose how much detail appears in the terminal. AkanApp also stores gateway and child process output in runtime/logs by default, using AKAN_LOG_FILE_LEVEL for structured Logger output and rotating files by date and size.

**logs**

```bash
AKAN_PUBLIC_LOG_LEVEL=debug
AKAN_LOG_FILE_LEVEL=trace
AKAN_MEMORY_LOG=1
AKAN_LOG_MAX_SIZE_MB=50
AKAN_LOG_MAX_FILES=100
```

File names include app name, environment, operation mode, local date, process key, and sequence. Direct console.log calls from child servers are captured through stdout/stderr pipes; direct gateway console.log calls are not part of Logger sink capture.

Runtime checks

Developer

Akan App

(gateway or solo)

Terminal Logs

Running / Ready

Requests, Sockets, Memory

Debug Details

Start with health when the app does not respond. Use metrics when the app responds but feels busy. Increase LOG_LEVEL or enable AKAN_MEMORY_LOG when you need more terminal detail.

### Memory And Replicas

A replica that serves pages is two processes: the server and its RSC worker. This is what this docs site, with 203 pages, used on Linux with 4 CPUs.

When

One replica

Two replicas and the gateway

- Just started — 160 MB — 370 MB

- Every page opened once — 540 MB — 930 MB

- 32 pages rendering at once, at the peak — 890 MB — 1,160 MB

- After 30 seconds with no request — 400 MB — 770 MB

Give one replica a limit of 1 GB, and more when many pages render at once: each one in progress adds 4 to 7 MB.

The replica count decides most of the memory: each further replica adds about 400 MB. Add one when the CPU is busy, not to be safe.

A page worker is replaced before the container runs out of memory. The workers of all replicas share 55% of it; `AKAN_RSC_WORKER_MAX_RSS_MB` sets a limit for each instead.

Memory that stays high right after a burst is not a leak. It falls once requests stop; watch the level it returns to.

When a process fails:

- AKAN_UPSTREAM_WAIT_MS (number (ms), default 5000): How long the gateway holds a request for a replica to be ready before it answers 503.

- AKAN_FATAL_UNHANDLED_REJECTION (0 | 1, default 0): 1 ends the process on an unhandled rejection, where it is only logged and reported.

### Hosted Apps

A server can serve other built apps under a path of its own. Each hosted app is a separate process with its own env and database. It starts on the first request under its path and stops after idleMs with no open request or socket, so an unused app takes no memory; the next request starts it again.

**apps/myapp/lib/option.ts**

```ts
import { AkanOption } from "akanjs/server";

export const option = new AkanOption().hostApps({
  path: "/apps",
  apps: {
    ticket: {
      dir: "/srv/apps/ticket",
      env: { AKAN_PUBLIC_APP_NAME: "ticket", AKAN_PUBLIC_ENV: "main", AKAN_SSR: "false", AKAN_CSR: "true" },
    },
  },
  admit: (req) => (req.headers.has("cookie") ? undefined : new Response("Sign in first", { status: 401 })),
});
```

/apps/ticket/api/list reaches the ticket app as /api/list, and its websocket and /mcp travel the same way. A redirect or cookie the app sends back is moved under /apps/ticket.

apps is a record, or a function from a name to its spec for apps decided at run time; a name is lowercase letters, digits, - and _, and one apps does not know answers 404.

admit runs before every request and socket: return a Response to answer it yourself, or { headers, context } to add headers to what the app receives and to name the caller.

A hosted app runs on the host's origin, so host only apps you trust as much as the host: the app receives the host's cookies and Authorization, and its pages can read the host's pages and the other apps'. Decide who may reach an app in admit, and give an app that must stay apart a host of its own.

- dir (string): The built app's folder, such as dist/apps/ticket.

  - required

- entry (string, default main.js): The file to start, relative to dir. A source folder with no main.js starts main.ts.

- env (Record<string, string>): The app's own variables. The host passes on PATH, HOME and the like, and none of its own env or secrets.

- idleMs (number, default 300000 (5 minutes)): How long the app stays up with nothing open. 0 never stops it.

- startTimeoutMs (number, default 15000 (15 seconds)): How long a request waits for the app to start before it answers 503.

The host counts open requests and sockets, and a scheduled job keeps its app up while it runs. Work that nothing open shows, such as a save debounced after the last socket closed, holds the app up with ServerHold. A stop waits for held work too, up to the shutdown timeout.

**apps/ticket/lib/_export/export.service.ts**

```ts
import { ServerHold } from "akanjs/service";

await ServerHold.during("export", () => this.writeExport(exportId));
```

With AKAN_SSR=false and AKAN_CSR=true the app serves its screens too: /apps/ticket/ opens its CSR document, and its routes, links, API calls, sockets, fonts and Image files all stay below /apps/ticket, so it also runs in an iframe of the host's page.

The app's code names no mount: it writes /list and the browser shows /apps/ticket/en/list. A root URL written by hand, such as an img src of /logo.png or a fetch of /api, is not moved, so use Image and the generated fetch. Pages rendered on the server are not served under a mount.

A hosted app needs no sign-in of its own. The host checks its session in admit and returns context, any JSON value naming the caller, and the app reads it as HostContext: an argument with .with(HostContext), or HostContext.of(context) in a guard.

A caller cannot send one. The host drops every x-akan-host-* header it receives, and the app believes the value only with a token its host made when it started the app. A fetch call a page makes while rendering on the server carries the same value to the app's own API, and never to another origin.

An endpoint taking .with(HostContext) refuses a call that has none, so a public endpoint declares { nullable: true } or leaves it out. A socket keeps the value its handshake had.

**host: lib/option.ts**

```ts
admit: async (req) => {
  const session = await sessionOf(req);
  if (!session) return new Response("Sign in first", { status: 401 });
  return { context: { userId: session.userId, role: session.role } };
},
```

**app: lib/ticket/ticket.signal.ts**

```ts
export class TicketEndpoint extends endpoint(srv.ticket, ({ query }) => ({
  myTickets: query([cnst.LightTicket], { guards: [Public] })
    .with(HostContext)
    .exec(async function (host) {
      const { userId } = host as { userId: string; role: string };
      return await this.ticketService.listOf(userId);
    }),
})) {}
```

The app's MCP endpoint is reached the same way, at /apps/ticket/mcp: admit runs first, so a tool reads the caller the host named as HostContext, and the host can name an agent there. When the app asks for a token itself, its resource and the metadata document its challenge points at are named below the mount.

A page on another origin, such as a native app's, can frame a hosted app, but the host's cookie is not sent in that frame. Put a short-lived pass right after the app's name, as in /apps/ticket/~<pass>/en, and return it from admit as segment. The app gets /en, and every address its page builds keeps the pass.

frameAncestors names who may frame that response. Anyone holding the address holds the pass, so bind it to one app and let it expire soon.

**host: lib/option.ts**

```ts
admit: async (req, name) => {
  const segment = new URL(req.url).pathname.split("/")[3] ?? "";
  if (!segment.startsWith("~")) return await admitBySession(req);
  const pass = await verifyPass(segment.slice(1), name);
  if (!pass) return new Response("Expired", { status: 401 });
  return { segment, frameAncestors: ["app://localhost", "https://app.localhost"], context: { userId: pass.userId } };
},
```

One build can serve many tenants, each on its own data. admit returns tenant beside context, and the host starts a process per tenant with the spec apps(name, tenant) returns, so that spec's env names the tenant's folders: AKAN_SQLITE_DIR for its databases, AKAN_WORKSPACE_ROOT for its stored files.

Tenants share the app's URL, each stops when idle and wakes for its own cron jobs, and the app's code reads and writes as if it were alone. A tenant name is up to 64 letters, digits, - and _, and apps must be a function once admit names one.

Tenants run one build, so an app that signs users in itself gets its own signing secret per tenant in env, or takes the caller from HostContext.

**host: lib/option.ts**

```ts
option.hostApps({
  path: "/apps",
  apps: (name, tenant) =>
    name === "ticket" && tenant
      ? {
          dir: "/srv/apps/ticket",
          env: { ...ticketEnv, AKAN_SQLITE_DIR: `/data/${tenant}/ticket`, AKAN_WORKSPACE_ROOT: `/data/${tenant}/ticket` },
        }
      : null,
  admit: async (req) => {
    const session = await sessionOf(req);
    if (!session) return new Response("Sign in first", { status: 401 });
    return { tenant: session.orgId, context: { userId: session.userId, role: session.role } };
  },
});
```

A stopped app still runs its cron jobs: the host starts it shortly before a job's next tick, and it stops again once the job is done. A job that fires every minute would keep the app from ever resting, so give it wake.

wake: false runs the job only while the app is up, and a function names when the job next has work (null for none), so the app is started for the first tick at or after it.

A queue job keeps the app up until it ends, and a delayed or retried job on the SQLite queue starts the app for its time. An interval, a timeout and a job waiting on the Redis queue run only while the app is up.

**apps/calendar/lib/calEvent/calEvent.signal.ts**

```ts
export class CalEventInternal extends internal(srv.calEvent, ({ cron }) => ({
  remind: cron("* * * * *", {
    async wake() {
      return await this.calEventService.nextReminderAt();
    },
  }).exec(async function () {
    await this.calEventService.sendDueReminders();
  }),
  purge: cron("0 4 * * *", { wake: false }).exec(async function () {
    await this.calEventService.purgeExpired();
  }),
})) {}
```

The host keeps each stopped app's wake time in its runtime folder, so a host that restarts still starts the app for it. Code outside a cron names its own time with ServerWake.watch(() => epochMsOrNull) from akanjs/service.

A hosted app answers its API, websocket, MCP and CSR screens under the path. Server-rendered pages are not rewritten for the prefix, so keep AKAN_SSR=false. A host with hosted apps runs one traffic replica; a batch replica beside it is fine.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Treat convention and generated-file rules as stronger than local style guesses.

