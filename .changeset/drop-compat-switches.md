---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

The switches that kept an older release's behaviour are gone, and only the behaviour they were kept beside remains.

- `AKAN_UNGUARDED_ENDPOINTS=open` is no longer read: an endpoint that declares no guards is refused, and outside local operation the server does not boot. `SignalContext.unguardedOpen()` is removed.
- `AKAN_ALLOW_DERIVED_JWT_SECRET=1` is no longer read: outside `local` the server boots only with `JWT_SECRET` or `security.jwtSecret`.
- `log` is no longer a log level. `AKAN_PUBLIC_LOG_LEVEL=log` falls back to `info` like any other unknown value, without a warning; `LogLevelInput` and `Logger.normalizeLevel` are removed, and the log query's `level=log` matches nothing.
- `SYNC_DOMAIN` is no longer read; `AKAN_PUBLIC_SYNC_NAVIGATION` is the only name.
- `bun run api:report --base` passes a `patch` changeset that changes or removes a declaration when it carries an `API-breaking: <how to upgrade>` line.

API-breaking: give every endpoint `guards` (`[Public]` to open one), set `JWT_SECRET` outside local, write `info` and `LogLevel` where `log` and `LogLevelInput` were, and drop calls to `Logger.normalizeLevel` and `SignalContext.unguardedOpen`.
