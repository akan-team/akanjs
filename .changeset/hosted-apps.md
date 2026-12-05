---
"akanjs": minor
---

feat(akanjs): a server hosts other built apps under a path, starting each on demand and stopping it once idle

An app that few people use at a time had to run as its own always-on server to be reachable, so ten small apps cost
ten servers' memory around the clock. `option.hostApps({ path, apps, admit })` lets one server serve other built apps
under a path of its own. Each hosted app is a separate process with its own env and database. It starts on the first
request under `<path>/<name>` (0.1 to 0.2 s for a small app) and stops once no request or socket has been open for
`idleMs`, five minutes by default. The next request starts it again.

- `/apps/ticket/api/list` reaches the `ticket` app as `/api/list`. Its websocket and `/mcp` travel the same way.
- A redirect or cookie the app sends back is moved under `/apps/ticket`, so its session cookie never rides the host's
  own requests.
- `apps` is a record, or a function from a name to its spec for apps decided at run time. A name it does not know
  answers 404.
- `admit(req, name)` runs before every request and socket. It answers with a `Response`, or returns
  `{ headers, context }` to add headers to what the app receives and to name the caller.
- The app gets `spec.env` and the few variables a process needs to start, and none of the host's env or secrets.
- An app that fails to start answers 503, and is tried again after a wait that doubles from 1 s to 30 s.

`ServerHold` in `akanjs/service` keeps a hosted app up for work that no open request or socket shows, such as a save
debounced after the last socket closed: `ServerHold.acquire(reason)` returns its release, and
`ServerHold.during(reason, work)` holds for one promise. A scheduled job holds while it runs. A server that stops now
waits for held work as well, up to its shutdown timeout.

Not in this release: a hosted app's pages are not rewritten for the prefix, so it is reached for its API, websocket
and MCP, with `AKAN_SSR=false` in its env. A host with hosted apps runs one traffic replica (a batch replica beside it
is fine), and refuses to boot with more.

Upgrade: no step is needed. In `akanjs/service`, the `health.pong` message gains `holds` and `ready` gains
`hostedPaths`, both optional. In `akanjs/server`, `AkanOption` gains `hostApps` and `getHostedApps`.
