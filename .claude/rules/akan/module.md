---
description: Domain modules under lib/: what each module file owns, and the modeling gotchas.
paths:
  - "apps/**/lib/**"
  - "libs/**/lib/**"
---

<!-- akan:generated -->

# Domain Modules

A business concept is one `lib/` folder holding its logic files
(`<model>.constant|dictionary|document|service|signal|store.ts`) and components
(`<Model>.Template|Unit|View|Zone|Util.tsx`). `constant`, `dictionary` and
`signal` are shared contracts with no platform-specific dependency; persistence and queries live in `document`,
orchestration in `service`, client state in `store`; `Template` is forms, `Unit` list/card items, `View` details,
`Zone` page sections, `Util` domain UI helpers.

- **`<model>.constant.ts`** — `enumOf("camelName", [...] as const)` classes, then
  `XInput → XObject → LightX → X → XInsight`, one blank line apart, `XInsight` even when empty. **Display and
  predicate logic goes on `LightX`** (`isNew()`, `canWrite(user?)`), which every `fetch` result carries, never a
  util module — the most commonly missed rule. A document (`by(cnst.X)`) lacks these methods and holds relation ids:
  a rule a service shares is a `static` over plain values the method calls. Collection helpers are `static` on `X`; a non-obvious field gets a short
  trailing comment. `Date` fields are prototype accessors that a spread drops — copy with `new cnst.X().set(user)`
  (`fieldRule`).
- **`<model>.document.ts`** — `XFilter extends from(...)` → `X extends by(...)` → `XModel extends into(...)`, `sort: {}`
  always present. Chain methods validate → mutate → `return this`, never `save()` (the caller saves, so chains compose),
  under a one-line transition comment. Atomic counters live on the Model class with the updater callback, returning
  `!!modifiedCount`; indexes and derived totals go in `static override _onSchema`. **Removal is soft** and reads see
  live rows unless `{ withRemoved: true }`; the one hard delete is `purge<Filter>` / `purgeMany`, for data past
  retention. `updateById` / `removeById` fire no hooks — a cascading or `_postRemove` model removes through
  `remove<Model>(id)`, and `pickAndWrite` writes through the save hooks (`queryRule`).
- **`<model>.service.ts`** — short: `return await this.change<Model>(id, (doc) => doc.chain())`, safe for two at once;
  or load, chain, `….save()`, after a check with `{ refuseOverwrite: true }` (`akan.save.lost-write`), a network call
  before the load. Side effects go in `override async _preUpdate` / `_postCreate`; fire-and-forget is `void`-ed. Load
  each referenced doc, save, then notify; writes that land together go in `this.transaction(async () => …)`, the notice
  in `this.afterCommit(…)` (`queryRule`); many new rows are one `create<Model>Many(rows)`. Return `null` / `false` for
  refused or not found; the signal decides if that errs.
- **`<model>.signal.ts`** — `XInternal` → `XSlice` → `XEndpoint`, all three even when empty; `exec` is a one-liner
  calling the service.
- **`<model>.store.ts`** — custom actions only for a toast, an optimistic update, or a multi-field write:
  `await fetch.X` → `this.setX(...)` → toast, or mutate the client model, `void fetch.*`, then commit.
  `this.pick(...)` when the value must exist, `this.get()` when it may not, `this.set({...})` to write; lists through
  the collection API (`xList.set(x).save()`), not spread. **Another store is reached through `this`**:
  `import type { RootStore } from "../st"` (type-only — `st.ts` imports every store), then
  `(this as unknown as RootStore).logout()` or `.set({ … })` / `.get()`; every store is mixed into one root at
  runtime, so the cast only names what `this` already is.
- **`<model>.dictionary.ts`** — empty stages still written:
  `.of() → .model() → .insight() → .query() → .sort() → .enum() → .slice() → .endpoint() → .error() → .translate()`;
  every `.arg()` named, framework `skip` / `limit` / `sort` included; `modelDictionary` / `scalarDictionary` /
  `serviceDictionary` by module kind.
- **`<module>.abstract.md`** — a title, one sentence naming what the module owns, a `## Rules` list of two to five
  invariants the code cannot show, an optional workflow chain (`draft -> signed -> active`). Never restate fields or
  types; update it when an invariant or workflow changes.

- **`{name}`, never `{{name}}`** (`no-double-brace-placeholder`), in a dictionary's `.error()` / `.translate()`.
  A number, per language: `{count, plural, one {# item} other {# items}}`; `'#'` is a plain `#`, `''` an
  apostrophe before a brace. A date: `{at, date, short}` or a dayjs format, with `i18n.timeZone`.
- **Never return a value from a store action** (`no-return-in-store-action`) — actions dispatch through `st.do.*` as
  `void`; write state with `this.set({ ... })`. A bare `return;`, a nested callback's `return`, a getter, and a `static`
  helper are fine.
- **Never read the clock or a random value in a store's first state** (`no-clock-in-store-state`, a warning) — a server
  makes that state once, so `dayjs()` there stays at the server's start for every visitor. Write `null` and read the
  clock in an action, an effect or the component that shows it.
- **Never redeclare a generated CRUD endpoint name** in `*.signal.ts` (`no-redeclare-predefined-endpoint`).
- **Never ask a list for more than 500 rows** (`no-oversized-list-limit`) — the server serves at most 500 per
  request and drops the rest without an error, so `fetch.xListInY(0, 10000)` silently stops at row 500. Page with
  skip/limit or `st.do.loadMoreOf<X>()` while `hasMoreOf<X>`, or compute the figure in an insight or an endpoint.

## Modeling And Query Gotchas

- **Slices return a query, not a list.** A slice `exec` must return `this.<model>Service.query<Filter>(...)`, never
  a `list<Filter>(...)` / `listBy...(...)` array. Returning an array type-checks but fails at runtime with
  `Unknown document field path: 0`. (See Recipe 3.)
- **Custom endpoint names must not collide with generated CRUD.** `create/update/remove/view/edit/merge<Model>`
  already exist wherever the slice mounts the verb. A collision builds green and the server refuses to boot
  (`[DI:fetch]`) — pick a distinct verb.
- **Numbers are `Int` or `Float`, never `Number`.** `field(Number)` / `.body("x", Number)` fail to typecheck.
- **Array fields use `field([T])`** — `tags: field([String])`, `images: field([File])`.
- **Reading a secret field needs an explicit select, and the two call sites spell it differently.**
  `field.secret(String)` values are stripped from query results by default. The model facade (`this.User` in the
  Model class, `this.userModel.User` from a service) takes the projection **bare** —
  `this.User.pickById(id, { passwordHash: true })`, likewise `pickOne` / `find` / `findOne` / `findById`. A generated
  filter accessor takes it **inside the option object** —
  `this.userModel.findByAccountId(accountId, statuses, { select: { passwordHash: true } })`. Handing `{ select: … }`
  to the facade projects a field named `select`, which no model has, and throws `Unknown document field path`.
- **`cascade` names a direction, and the wrong one is a data loss** — `removeRef` on the relation the owner holds,
  `removeWith` on the child's reference to its owner. A query-level removal fires no hooks and therefore no cascade.
- **`q.search()` is a filter node, not a slice requirement.** `bySearch: filter().arg("text", String).query((text,
  q) => q.search(text, { prefix: true }))` generates `listBySearch` / `countBySearch` / `queryBySearch` /
  `insightBySearch` for free. Only add a search *slice* when the model's data is safe to enumerate.

## Akan Module Abstracts

- Before changing a module, read its `*.abstract.md` first. Update it when business invariants, workflows, or public
  behavior change, not for formatting, imports or style.
- Service modules live in `lib/_<service>`, but their abstract file is `<service>.abstract.md`.
- `akan quality scan` warns of an abstract past 300 lines.
