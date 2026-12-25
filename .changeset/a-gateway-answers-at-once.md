---
"akanjs": patch
"@akanjs/devkit": patch
---

A server with several replicas keeps answering as its traffic grows:

- Its gateway is no longer bound by how many fetches Bun runs at a time by default. The generated Dockerfile sets
  `BUN_CONFIG_MAX_HTTP_REQUESTS`, `akan start` and a gateway hand it to what they start, and `bun main.js` on macOS or
  Linux begins again with it as the same process. On Windows, or with `main.ts` run in production, set it yourself; the
  gateway warns where it is missing.
- The gateway holds as many requests as the memory allows: 512 on 1 GiB, 2048 on 4 GiB, 4096 at most. One address, an
  IPv6 one by its /64, gets at most as many as are still free. Past that it answers 503 or 429 at once with
  `Retry-After`. A page's calls to its own server have room of their own. `AKAN_MAX_OPEN_REQUESTS` and
  `AKAN_MAX_OPEN_REQUESTS_PER_IP` (`off` behind a proxy that names no caller) set both.
- A replica too busy to take a connection for a moment is waited for. It used to be restarted, with everything it was
  working on.
- An endpoint may take longer than five minutes behind the gateway, and in a hosted app. The caller used to get a 500
  while it ran on.
- Replicas are replaced for the health pings they leave unanswered, so a gateway that stood still for a few seconds no
  longer restarts all of them. An `AKAN_HEALTH_TIMEOUT_MS` shorter than two pings is raised to 4000.

An operator sees more of it. `akan_gateway_failures_total{reason,status_class}` counts what the gateway refused or lost,
beside gauges for its open requests and for the replicas that are ready, and refusals are logged once a minute.
`lastRestartReason` keeps the reason of a restart instead of the exit code that followed. A replica still starting reads
`starting`, not `healthy`, and a warning names it each minute.

With or without a gateway:

- A request whose body stops arriving is closed after `AKAN_IDLE_TIMEOUT`. An upload goes on however slow it is, as long
  as it moves, and a handler may still take its time.
- `AKAN_MAX_WEBSOCKETS` and `AKAN_MAX_WEBSOCKETS_PER_IP` also hold on a server of one process, and count an IPv6 address
  by its /64.

A job that starts thousands of `fetch` calls at once was held to 256 of them by Bun. Bound such a job itself, or, on a
server of one process, set `BUN_CONFIG_MAX_HTTP_REQUESTS=256` in `docker.env`; a gateway would live by that number too.

API-compatible: `applyBuildEnv` takes an optional third argument.
