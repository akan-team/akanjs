<!-- akan:generated -->

## Cascade Remove — the `cascade` option

**The value names the direction, and getting it wrong is a data loss.** The two actions can sit on the same field
shape, so `cascade` never means "related" — it means one of exactly these:

- `removeRef` — *when I am removed, remove what this field points at.* Declared on the relation the owner holds:
  `image: field(File, { cascade: "removeRef" })`, arrays included. Only a relation accepts it; a primitive, a bare
  `ID`, and a scalar each fail the class build.
- `removeWith` — *when what this field points at is removed, remove me.* Declared on the child's own reference to
  its owner, so the owner never learns about its children and a lib model can be extended by an app's. Three forms:
  a relation (`field(AgentSession, { cascade: "removeWith" })`), an id with `ref`, or a polymorphic id with
  `refPath`. An array, a Map, `ref` together with `refPath`, and a field naming no owner each fail the class build.
- **A `refPath` must name an `enumOf` field** — a free-form owner type is unknowable at build time, so every
  model's removal would have to sweep the polymorphic table on the chance it is the owner.
- **`cascade: "removeWithAny"` buys that sweep on purpose**, for the one shape an enum cannot express: a child
  whose owner is any model in the app, named by a free-form `String` holding the owner's refName. It is a third
  action rather than a flag beside `removeWith`, because the widening and the direction are one decision — the
  option type pairs the action with the `refPath` it reads the owner off, so neither can be declared alone.

  ```ts
  parent: field(ID, { refPath: "parentType", cascade: "removeWithAny" }),
  parentType: field(String),   // holds the owner's refName
  ```

  The lookup itself is cheap — the declaration auto-creates the same `{ removedAt, typeKey, fk }` index, so a
  removal that owns nothing is one index probe returning zero rows, not a scan. **The price is bulk: one wildcard
  edge anywhere turns every cascade in the app back to one document at a time**, because a query-level removal of
  *any* model would never look for its wildcard children. The boot log names the edges in one `info` line.

  Refused at the class build: `removeWithAny` on a `refPath` that already names an `enumOf` (the enum names the
  candidates and indexes better — use `removeWith`), a `typeKey` that is not a `String` (the sweep matches a
  refName against that column, and a column that cannot hold one silently finds nothing), and the action with no
  `refPath` at all, a type error at the call site too. A wildcard owner names no module, so the mount check at boot
  passes it.
- **A cascade goes through the target's service, never its model** — that path is what runs the target's
  `_postRemove`, where a module puts the side effect the removal has to carry, outside work in `this.afterCommit`.
- **A step that fails does not stop the others**: the first error is thrown at the end and the rest are logged; inside
  a transaction the first one ends it. `remove<Model>(id)` called again removes what is left, runs no hook of that
  document and throws `NoDocumentError`, since the row itself is gone: a caller's next line runs once.
- **Bulk is decided at boot, per target model, for both directions.** A target with no `remove` schema hook, no
  `_pre`/`_postRemove`, no cascade of its own, and no children takes one `removeManyByQuery`. Adding a
  `_postRemove` flips it back to one document at a time, which only the boot log shows.
- **The plan is sealed after every service is live**, so a `listenPost("remove")` registered in `onInit` counts,
  and an unmounted `removeRef` target or `removeWith` owner fails the boot rather than the first removal. An
  unmounted `refPath` candidate only warns, since that list spans optional modules by design.
- **Nothing checks whether another document still references the same target.** `File` in particular is deduped
  by `origin`, so two parents can share one row; `removeRef` claims the field owns its target exclusively. Removing
  the first parent removes the shared row; the second parent's cascade later skips it, since a live-row lookup per
  edge (200 ids at a time) drops a target that is already gone, and still runs the rest of its edges.
- **A reference no cascade removes keeps pointing at the removed row, and a response reads it live-only**: a list
  leaves the target out, an optional field reads `null`, and a required one answers 404
  `base.error.relationNotFound` naming the model and the field path. Make a reference whose target can go first
  `.optional()`, or let it go with the target through `removeWith`.
- Removal is soft (`removedAt`), but the storage delete a `_postRemove` performs is not — a cascade is not
  restorable, and reviving the owner does not revive what went with it.
- A `removeWith` declaration **auto-creates its index** (`{ removedAt, fk }`, or `{ removedAt, typeKey, fk }` when
  polymorphic); every non-base field lives in the `_doc` JSON column, so the lookup would otherwise scan the table.
- **Query-level removes fire no hooks and therefore no cascade** — `removeManyByQuery` / `updateManyByQuery`, the
  generated `remove<Filter>` / `update<Filter>`, and the facade's `removeById` / `updateById`. When it
  cascades, `remove<Model>(id)`, or `remove<Model>Many(ids)`: one transaction, all or none.
- Cascades are **idempotent**: `removedAt IS NULL` is ANDed into every query-level write, and a remove never takes
  `{ withRemoved: true }`, so an already-removed row keeps its original `removedAt`. Every document a cascade
  removes one at a time joins a visited set carried down the whole chain (a bulk target never does), so a target held
  by two `removeRef` fields (or twice in one array) is removed once and cycles are cut; the depth cap is 16.
  `q.search()` cannot see removed rows (the mirror drops them), so search with the flag throws, as does `upsert` with
  it.
