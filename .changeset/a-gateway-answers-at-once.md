---
"akanjs": patch
"@akanjs/devkit": patch
---

A server with several replicas keeps answering as its traffic grows:

- Its gateway holds as many requests at once as the memory allows: 256 on 512 MiB or less, 512 on 1 GiB, 2048 on 4 GiB,
  4096 at most. Past that it answers 503 at once with `Retry-After`. `AKAN_MAX_OPEN_REQUESTS` sets another number, and
  the server warns as it starts where that is more than its memory fits.
- What takes the memory is a long answer its caller is slow to read, so answers over 256 KB go out in places of their
  own: 16 on 512 MiB, 64 on 1 GiB, 256 on 4 GiB, or an eighth of the number set, where that is more. One of 2 MB or more
  takes a whole place, a shorter one a part. Twice as many wait for a place, and a read past those gets 503, or is cut
  where its length was not known. Shorter answers, event streams and the answers to writes never wait.
  A refused `Range` request is answered after a second and with no text, for players that ask again at once.
- A person watching a video that your replicas send takes one such place, so 16 can watch at once on 512 MiB and 64 on
  1 GiB. Set `AKAN_MAX_OPEN_REQUESTS` to eight times the viewers you expect for more, or better, serve videos from your
  storage or a CDN.
- One address, an IPv6 one by its /64, gets at most as many places as are still free, so half of them when it is alone,
  and 429 past that. Several addresses are counted each for itself. Behind a proxy that adds to `x-forwarded-for`, name
  the proxy in `AKAN_TRUSTED_PROXIES`, so that callers are told apart. `AKAN_MAX_OPEN_REQUESTS_PER_IP` sets a number, or
  `off`, which a proxy that names no caller needs. A page's calls to its own server have room of their own.
- This takes `BUN_CONFIG_MAX_HTTP_REQUESTS` in the env a server starts with. The generated Dockerfile sets it, `akan
  start` and a gateway hand it to what they start, and `bun main.js` on macOS or Linux begins again with it as the same
  process. Set it to 65535 yourself on Windows, with `main.ts` run in production, and under a process manager that keeps
  an IPC channel, such as pm2 in fork mode. Where it is missing, or 256, the gateway holds 120 requests, 60 from one
  address alone, refuses the others instead of letting them wait, and warns as it starts.
- A replica too busy to take a connection for a moment is waited for. It used to be restarted, with everything it was
  working on.
- An endpoint may take longer than five minutes behind the gateway, and in a hosted app. The caller used to get a 500
  while it ran on.
- Replicas are replaced for the health pings they leave unanswered, so a gateway that stood still for a few seconds no
  longer restarts all of them. An `AKAN_HEALTH_TIMEOUT_MS` shorter than two pings is raised to 4000.

An operator sees more of it. `akan_gateway_failures_total{reason,status_class}` counts what the gateway refused or lost,
beside gauges for its open requests, for the places of long answers and those that wait for one, and for the replicas
that are ready, and refusals are logged once a minute. `lastRestartReason` keeps the reason of a restart instead of the
exit code that followed. A replica still starting reads `starting`, not `healthy`, and a warning names it each minute.

With or without a gateway:

- A request whose body stops arriving is closed after `AKAN_IDLE_TIMEOUT`. An upload goes on however slow it is, as long
  as it moves, and a handler may still take its time.
- `AKAN_MAX_WEBSOCKETS` and `AKAN_MAX_WEBSOCKETS_PER_IP` also hold on a server of one process, and count an IPv6 address
  by its /64.

A job that starts thousands of `fetch` calls at once now has them all under way, where Bun ran 256 and kept the rest
waiting. Bound such a job itself, or, on a server of one process, set `BUN_CONFIG_MAX_HTTP_REQUESTS=256` in
`docker.env`; a gateway would live by that number too.

API-compatible: `applyBuildEnv` takes an optional third argument, `HttpClient.callerHeaders` an optional second, and
`ServerLimits.holdOpen` hands its handler the body that is still arriving.
