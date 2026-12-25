# akanjs/service

- Source: /references/akanjs/service
- Mirror: /llms/pages/references/akanjs/service.md
- Section: references
- Category: AkanJS Reference
- Priority: P0

## Headings

- akanjs/service (#akanjs-service)
- serve (#serve)
- adapt (#adapt)
- Adaptor Roles (#roles)
- Adaptor Contracts (#contracts)
- Server Helpers (#helpers)
- Agent And Models (#agent)
- Errors (#errors)

## Content

### akanjs/service

`akanjs/service` is the server's business layer. `serve` declares the service of a module and `adapt` declares an adaptor it plugs in. The rest is the built-in infrastructure behind both: roles, their implementations and helpers. All of it is server code.

What It Exports

Export

- serve: Declares a service: a module's business logic, with what it needs injected.

- adapt: Declares an adaptor: one shared object around an outside API, a driver or a file store.

- …AdaptorRole: The nine infrastructure roles an app may refill, such as `StorageAdaptorRole`.

- StorageAdaptor, CacheAdaptor, LlmAdaptor: The contracts an implementation of a role has to meet.

- RateLimit, EndpointCacheControl, InsightQuery, ServerHold, ServerWake: Helpers for server code.

- AgentService, OpenaiLlm, AnthropicLlm: Model calls from the server, and the adaptors behind them.

- DuplicateKeyError, DatabaseUnavailableError, DocumentStoreError: The errors this entry throws.

- The Service File — Service shapes, generated methods, hooks and the flow of a business method.

- Dependency Injection — Injecting services, writing an adaptor and swapping a built-in one.

- AkanOption — `lib/option.ts`: where `use()` values and adaptor overrides are registered.

- Server Agent Loop — `agentService.loop`, tools, approval, and writing an LLM adaptor.

### serve

`serve` returns the class a service extends. Its arguments, in order:

- db.<model> | "<name>" as const: A database module's model, or the name of a service that has none.

- { enabled?, serverMode?, operationMode? }: Optional. Which processes load the module, endpoints included.

- (builder) => ({ … }): What to inject. Each key becomes a property on `this`.

- ...libServices: Service classes of a library this one extends, as in `...user.services`.

Options

- enabled (boolean | (() => boolean), default true): `false` leaves the module out. Wins over `serverMode`.

- serverMode ("batch" | "federation"): Loads only in processes of that mode, and in one that runs as `all`.

- operationMode (("local" | "edge" | "cloud" | …)[]): Loads only in those operation modes.

On Every Service

A database service adds `<model>Model`, the CRUD methods and the methods of each filter query to these:

Member

- logger: A `Logger` named after the class.

- onInit(), onServe(), onDestroy(): At every boot, scripts included; before a serving process opens its port; at shutdown.

- transaction(fn): Runs every write of `fn` as one transaction, and rolls all back when it throws.

- afterCommit(fn): Runs `fn` once the open transaction commits, or at once when there is none.

- listenPre(event, fn), listenPost(event, fn): Database services only: hears the model's writes. The answer stops listening.

The Injection Builder

`serve` offers all seven helpers and `adapt` the four that need no module:

Helper

adapt

- From other modules

  - service<srv.X>(): Another service. The key ends in `Service`.

  - signal<sig.X>(): A server signal, to publish or enqueue. The key ends in `Signal`.

  - database(): This module's own model. A database service already has it.

- From the server

  - plug(Adaptor, pick?): An adaptor, or whatever fills that role. `pick` takes one part of it.

  - use<T>(): A value registered with `option.use()` under the same key.

  - env((env) => value): A value computed once from the server env.

  - memory(Type, option?): State that outlives one call.

available

not available

Its options are `default`, `of` (the value type of a `Map`), `ttl` in milliseconds, a `get` and `set` pair that converts the stored value, and `local`. With `{ local: true }` the property is a plain value on this instance. Otherwise it lives in the cache adaptor and answers these methods; a `Map` memory takes the entry's key first:

Method

- get(), set(value, { expireAt? }), delete(): Read, write and clear it.

- getDel(), setIfAbsent(value, option?), incr(by?, option?): Atomic steps: take it once, first writer wins, count.

- getOrInsert(key, value), getOrInsertComputed(key, fn): Maps only: reads an entry, filling it when absent.

- keys(), entries(), forEach(fn), clear(): Maps only: the whole map.

### adapt

`adapt(name, builder?)` returns the class an adaptor extends, with `logger`, `onInit()` and `onDestroy()`. One instance serves the whole process. Write the name `as const`, and use one no other adaptor has.

**apps/koyo/srvkit/weatherApi.ts**

```typescript
import { adapt } from "akanjs/service";

import type { ModulesOptions } from "../lib/option";

export class WeatherApi extends adapt("weatherApi" as const, ({ env, memory }) => ({
  apiKey: env((options: ModulesOptions) => options.weatherKey),
  forecasts: memory(Map, { of: String, ttl: 600_000 }),
})) {
  async forecast(city: string) {
    return await this.forecasts.getOrInsertComputed(city, async () => {
      const response = await fetch(`https://weather.example.com/${city}?key=${this.apiKey}`);
      return await response.text();
    });
  }
}
```

A service takes it with `weatherApi: plug(WeatherApi)`.

### Adaptor Roles

Plug a role, not an implementation, and the app's database mode picks what fills it:

Role

single

multiple · cluster

Contract

- `DatabaseAdaptorRole` — `SqliteDatabase` — `SqliteDatabase` · `PostgresDatabase` — `DatabaseAdaptor`

- `CacheAdaptorRole` — `SolidCache` — `RedisCache` — `CacheAdaptor`

- `QueueAdaptorRole` — `SolidQueue` — `BullQueue` — `QueueAdaptor`

- `WebsocketAdaptorRole` — `SolidPubSub` — `WebSocketRedisAdaptor` — `WebsocketAdaptor`

- `StorageAdaptorRole` — `BlobStorage` — `BlobStorage` — `StorageAdaptor`

- `ScheduleAdaptorRole` — `Scheduler` — `Scheduler` — `ScheduleAdaptor`

- `LoggingAdaptorRole` — `ConsoleLogger` — `ConsoleLogger` — `LoggingAdaptor`

- `CompressAdaptorRole` — `JsonCompressor` — `JsonCompressor` — `CompressAdaptor`

- `LlmAdaptorRole` — `OpenaiLlm` — `OpenaiLlm` — `LlmAdaptor`

To fill one yourself, write a class that implements the contract and name it in `lib/option.ts`: `option.applyAdaptor(StorageAdaptorRole, R2Storage)`. The last override of a role wins.

### Adaptor Contracts

These are the three an app most often implements or calls. The other contracts in the table above are interfaces of the same entry.

- uploadDataFromLocal(request), uploadDataFromStream(request): Stores a file from disk and answers its address, or a stream that reports through callbacks.

- readData(path), readDataAsJson(path), saveData(request): A stream, parsed JSON, or a copy on the local disk.

- getDataList(prefix?), copyData(request): The addresses directly under a prefix, and a copy inside the store.

- deleteData(url), deleteDataByPath(path): `false` when nothing was deleted.

- resolveLocalPath?(path, access?): Only where files are on this disk. `null` refuses the key: reject the request.

- get, set, delete, getDel, setIfAbsent, incr: One value under `(topic, key)`. `set`, `setIfAbsent` and `incr` take `{ expireAt }`.

- hget, hset, hdelete, hgetDel, hsetIfAbsent, hincr, hkeys, hentries, hclear: The same on a map of entries.

- acquireLease, renewLease, releaseLease: A lock with an owner and a lifetime, for work only one instance may do.

Member

- chat(request, onDelta?, signal?): One model turn. `null` only when no key or model is configured.

- accepts?: `{ image?, document? }`: what the model reads besides text. Omitted means text only.

- limits?: What is known of the context window and the answer ceiling.

### Server Helpers

`RateLimit` and `EndpointCacheControl` are adaptors: take them with `plug()`. The others are called as they are.

- RateLimit: Counts a key of your own across instances. Answers `{ ok: true }` or `{ ok: false, retryAfterMs }`. — Example: `await this.rateLimit.consume(phone, { calls: 5, windowMs: 3_600_000 });`

- EndpointCacheControl: Drops an endpoint's `{ cache }` answers before their TTL. — Example: `await this.endpointCache.invalidate("bannerListInPublic");`

- InsightQuery: Runs one read-only SQL statement: 1,000 rows at most, 10 seconds by default. — Example: `await new InsightQuery(this.database).run(sql, { limit: 200 });`

- ServerHold: Keeps the server up, and a shutdown waiting, for work no request shows. — Example: `await ServerHold.during("export", () => this.writeExport(exportId));`

- ServerWake: Tells a host that stopped this server idle when to start it again. — Example: `ServerWake.watch(async () => this.nextRunAt);`

**`InsightQuery` passes every guard.** It reads the rows of any model, removed ones too, though never the stored document itself (`_doc`). Put it behind an endpoint only the app's top administrators may call.

### Agent And Models

- AgentService: `loop(request)` runs a whole agent turn with tools; `runTurn(request)` is one model call. — Example: `agentService: service<AgentService>(),`

- OpenaiLlm, AnthropicLlm: The two adaptors that ship. `OpenaiLlm` also serves hosts that speak the same wire.

- LlmContext, LlmOverflow, OpenaiDialect: Parts for writing an adaptor of your own.

- AgentMeter, AgentRelayPolicy: Behind the quota, usage and request-policy settings of `AkanOption`.

- AgentToolsRole: The app's MCP tools as an account sees them: `listAs(account)` and `callAs(account, call)`.

### Errors

Each is an `AkanError`. Tell them apart by code, as in `AkanError.is(error, "duplicateKey")`; a rule of your own throws the module's `Err` instead.

Error

Status

Thrown when

- `DuplicateKeyError` — 409 — A write would repeat a unique value. `model` and `fields` name it; the value is never carried.

- `DatabaseUnavailableError` — 503 — The database is locked, unreachable or cannot write just now. Try again later.

- `DocumentStoreError` — 500 · 400 — A query, schema or stored row is wrong. 400 for a value that cannot be stored.

- `InjectError` — at boot — An injection names something not registered, not ready, or under a wrong key.

- `InsightQueryError` — 400 · 504 · 500 — `InsightQuery` refused the statement, ran out of time, or has no read-only connection.

- `LiveRoomLimitError` — 429 — A socket, a caller or a model holds as many live lists as it may.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Respect server/client subpath boundaries when importing Akan APIs.

