---
"akanjs": major
"@akanjs/devkit": major
---

The names deprecated in 3.2.0 or earlier are removed from `akanjs`, and the ones deprecated in 3.3.0 from `@akanjs/devkit`. Typecheck points at each use; the list below says what to write instead.

- **`akanjs/common`**
  - `Logger#log()` and `Logger.log()`: call `.info()`, the level they already wrote at. `AKAN_PUBLIC_LOG_LEVEL=log` still boots and means `info`.
  - `cookieHeaderHasAuthToken(header)`: `CookieJar.parse(header).names().some(isAuthTokenKey)`.
  - `readAuthToken(read)`: `readSessionToken(jar).token`, which also tells a duplicated session cookie apart.
  - `FetchPolicy.cache`: nothing, it had no effect; an endpoint reuses its answer with `query(T, { cache })`.
  - `FetchPolicy.onError`: nothing, it had no effect; catch the call's rejection.
  - `FetchPolicy.partial`: nothing, it had no effect; a query answers its whole return.
- **`akanjs/client`**
  - `PageErrInstance`: `Err` from `akanjs/common`.
  - `PageErrConstructor`: `ErrConstructor` from `akanjs/common`.
- **`akanjs/dictionary`**
  - `ErrInstance`: `Err` from `akanjs/common`.
- **`akanjs/document`**
  - `countDocuments(query)` on a model: `count(query)`.
- **`akanjs/fetch`**
  - `parseCookieHeader(header)`: `CookieJar.parse(header)` from `akanjs/common`. It keeps every copy of a duplicated cookie, where the old parser kept the last one.
- **`akanjs/server`**
  - The `@Transaction()` decorator: wrap the method body in `this.transaction(async () => …)`, which every service has.
  - `cookies` on a websocket's `AppWsData`: read `jar`.
- **`akanjs/service` and `akanjs/signal`**
  - `AgentRequestContext`: `AgentTurnContext`. `AgentRelayPolicy.apply` takes only an `AgentTurnContext` now; build one with `AgentMeter.turnOf(account, { ip })`.
  - `.body()` on a slice: `.search()`. A slice is loaded with no request body, so a `.body()` argument never arrived.
- **`@akanjs/devkit`**
  - `FileEditor` (`@akanjs/devkit/util/fileEditor`), `selectModel` (`@akanjs/devkit/util/selectModel`), and `parseTsConfig`, `collectImportedFiles`, `collectExportedFiles`, `createTsProgram`, `createSymbolCache`, `analyzeProperties` and `getRelatedCnsts` (`@akanjs/devkit/workspace/getRelatedCnsts`): nothing. Their entry points are gone with them.
  - The `no-deprecated-log-level` lint rule stays and now says `Logger` has no `.log()`.
