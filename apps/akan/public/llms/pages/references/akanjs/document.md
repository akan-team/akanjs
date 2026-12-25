# akanjs/document

- Source: /references/akanjs/document
- Mirror: /llms/pages/references/akanjs/document.md
- Section: references
- Category: AkanJS Reference
- Priority: P0

## Headings

- akanjs/document (#akanjs-document)
- by (#by)
- from (#from)
- into (#into)
- Loaders And Cache (#loaders-and-cache)
- DocumentSchema (#DocumentSchema)
- Helpers And Types (#helpers)
- Errors (#errors)

## Content

### akanjs/document

`akanjs/document` is the database side of a module. Every `*.document.ts` declares three classes with it, always in this order: the document with `by`, the filter with `from`, and the model with `into`. It is server code; the browser reaches data through signals.

What It Exports

Export

- by: Declares the class of one loaded record, where its state changes live.

- from, filter: Declares a model's named queries and sorts. `filter()` starts one query.

- into: Declares the model class: the table, its loaders, its cache and the generated methods.

- DataLoader, CacheDatabase: What a declared loader and `this.<model>Cache` are.

- DocumentSchema, SchemaOf: What `_onSchema(schema)` receives, for indexes and write hooks.

- documentQueryHelper, createDocumentId: The `q` helpers outside a filter, and a new document id.

- DatabaseRegistry: Finds a module's document, model and filter classes by refName at runtime.

- NoDocumentError, FilterQueryError, DocumentQueryError, DocumentDeclarationError: The errors this entry throws.

- The Document File — How the three classes are laid out, and the methods each query generates.

- Querying — Filters, totals per group, raw SQL and reading in batches, by example.

- Writing — Which write runs hooks, and which goes straight to the database.

- Text Search — `q.search` from the field role to the tuned query.

### by

`by(cnst.Ticket)` builds the document class from the full constant class. An app that extends a library's model passes the library's document after it, `by(cnst.User, ...user.docs)`, and keeps its methods. A scalar takes the same call with its one class.

On Every Document

- set(data) ((data: Partial<Doc>) => this): Changes several fields in memory. Nothing is written until `save()`.

- save(options?) ((options?: DocumentSaveOptions) => Promise<this>): Validates, writes the changed fields and runs the `save` hooks. A new document is inserted.

- refresh() (() => Promise<this>): Reads the stored values again into this document.

- isModified(field?) ((field?: string) => boolean): Whether the field, or any field, changed. For hooks: a document from a plain read throws.

- toObject() (() => DocumentModel<Doc>): A plain copy of the stored shape, with no methods on it. `toJSON()` is the same.

save() Options

- refuseOverwrite (boolean, default false): Throws `base.error.changedMeanwhile` (409) when a field being saved was changed by someone else.

- touch (boolean, default true): `false` leaves `updatedAt` as stored, for bookkeeping that is no edit.

### from

`from(cnst.Ticket, (filter) => ({ query, sort }))` declares the filter class. Each entry of `query` starts with `filter()` and ends with `.query()`. A library's filter class goes last, and its queries and sorts are added.

- .arg(name, type, option?): Adds a required argument. `type` is a primitive, an enum, a scalar, or a list of one.

- .opt(name, type, option?): Adds an optional argument. Only another optional argument may follow it.

- .query((...args, q) => query): Ends the chain with the condition. An omitted optional argument is `undefined` or `null` here.

- option.ref (string): The refName an `ID` argument points at, so the admin panel shows a picker.

- option.default: Shown by the dev tools. It does not fill an argument the caller leaves out.

- option.maxItems (number, default 1000): The most items a request may send in a list argument.

Read Options

The methods a query generates take these as the last argument:

Option

list · listIds

find · pick

What it does

- `sort` — `string` — `string` — A sort key of the filter. An undeclared one is refused.

- `skip` — `number` — `number` — How many matches to pass over first.

- `limit` — `number` — — — The most rows to read.

- `sample` — `number` — `boolean` — Random matches instead of a sort: that many, or one.

- `select` — `{ field: true }` — `{ field: true }` — Reads only the named fields; the only way to a `field.secret`.

### into

`into` ties the two classes to the table. Its arguments, in order:

- Ticket: The document class from `by`.

- TicketFilter: The filter class from `from`.

- cnst.ticket: The module's registered constant model, in camelCase, not the class.

- ({ byField, byArrayField, byQuery }) => ({ … }): The loaders. Write `() => ({})` when there are none.

- ...libModels: Model classes of a library this one extends: their methods, loaders and indexes come along.

Inside the class, `this.Ticket` is the table, `this.ticketLoader` the id loader and `this.ticketCache` a cache of the module's own. A query argument is a plain object or what `query<Filter>` returns.

Reading The Table

Method

- pickById(id, select?), pickOne(query, select?): One document, or `NoDocumentError`.

- findById, findOne, find: The same, answering `null` or `[]`. `find` and `findOne` chain `.sort()`, `.skip()`, `.select()`.

- find(query).batches(size?): An async generator over every match, 500 at a time by default. Other requests run in between.

- count(query), exists(query): How many match, or the id of one that does (`null` when none).

- group(query, { by, day, sum, min, max }): One `{ key, day, count, sum, min, max }` per group, in one statement.

- latestPer(query, { by, at? }): The newest match for each value of a field. `at` defaults to `createdAt`.

- sample(query, size?), sampleOne(query): Random matches.

Writing The Table

- new this.Ticket(data): An unsaved document; its `save()` inserts it. Hooks run.

- pickAndWrite(id, data), pickOneAndWrite(query, data): Loads, sets and saves one document. Hooks run.

- updateOne, updateMany, updateById: One UPDATE statement, answering an `UpdateResult`. No hook.

- removeOne, removeMany, removeById: Stamps `removedAt`. No hook, no cascade.

- purgeMany(query, { limit? }): Deletes matches for good, removed rows too, and answers how many. An empty query is refused.

- upsertById(data, { where?, withRemoved?, preserveTimestamps? }): Writes a whole row under its own id, for a sync or a backfill. `UpdateResult` with `where`.

- bulkWrite([{ updateOne: { filter, update, upsert? } }]): Several updates in one call.

- listenPre(event, fn), listenPost(event, fn): Adds a write hook from outside the schema. The answer removes it.

Options

The tags name the methods that take each one:

- touch (boolean, default true, save, update, pickAndWrite): `false` leaves `updatedAt` alone.

- withRemoved (boolean, default false, find, count, exists, update): Reaches removed rows too. No request can set it.

- upsert (boolean, default false, updateOne, updateById): Inserts a row when none matches. Not together with `withRemoved`.

Update Helpers

An update is a plain patch, or a function that receives these helpers:

Helper

- set, unset: Writes a value, or clears the field.

- inc, mul, min, max: Numbers: add (1 by default), multiply, or keep the smaller or larger.

- push, pull, addToSet: Lists: append, take out, or append only when absent.

- setOnInsert: Written only when `upsert` inserts the row.

**apps/koyo/lib/story/story.document.ts**

```typescript
import { ID } from "akanjs/base";
import { by, from, into } from "akanjs/document";

import * as cnst from "../cnst";

export class Story extends by(cnst.Story) {}

export class StoryFilter extends from(cnst.Story, (filter) => ({
  query: {
    byAuthor: filter()
      .arg("author", ID, { ref: "user" })
      .query((author) => ({ author })),
  },
  sort: { popular: { viewCount: -1 } },
})) {}

export class StoryModel extends into(Story, StoryFilter, cnst.story, ({ byField }) => ({
  storySlugLoader: byField("slug"),
})) {
  async addView(storyId: string) {
    const { modifiedCount } = await this.Story.updateById(storyId, ({ inc }) => ({ viewCount: inc() }), {
      touch: false,
    });
    return !!modifiedCount;
  }
  async countByStatus(author: string) {
    return await this.Story.group(this.queryByAuthor(author), { by: ["status"] });
  }
}
```

**A write by query runs no hook and no cascade.** On a model whose removal also deletes a file or closes a child, remove one at a time with the service's `remove<Model>`.

### Loaders And Cache

Each builder takes the field, a default query and `{ cache }`: `byField(field, query?, option?)`. The result is a `DataLoader`, which groups lookups into one query for every 500 keys:

- load(key): One document or `null`. The calls of one tick share a query.

- loadMany(keys): One answer per key, in the keys' order. A failed key is an `Error` in the list.

- clear(key), clearAll(), prime(key, value): Drop a kept key, drop them all, or put one in. Only for a loader with `cache`.

`cache` is `false` by default, a number of milliseconds, or `true` for as long as the process runs. Every instance keeps its own keys, so leave it off for a lookup that decides access.

`this.<model>Cache` keeps values in the app's cache adaptor, shared by every instance and apart from other modules:

- get(topic, key), set(topic, key, value, { expireAt? }), delete(topic, key): One value under a topic and a key.

- getDel, setIfAbsent, incr(topic, key, by?, { expireAt? }): Atomic steps: take once, first writer wins, count.

- hget, hset, hdelete, hgetDel, hsetIfAbsent, hincr: The same on one entry of a map: `(topic, key, subKey, …)`.

- hkeys, hentries, hclear: The whole map: its keys, its entries, or empty it.

### DocumentSchema

`static override _onSchema(schema: SchemaOf<TicketModel, Ticket>)` receives it once, when the model is set up:

- index(fields, { unique?, where?, name? }): Declares an index. `fields` maps each path to `1` or `-1`.

- createIndex(name): The same as a chain: `.path(field, order?)`, `.unique()`, `.where(query)`, `.done()`.

- pre(event, fn), post(event, fn): `"save"`, `"create"`, `"update"` or `"remove"`. `fn(next, type, previous)` has the document as `this`.

- removePre(event, fn), removePost(event, fn): Takes that hook back out.

`pre` hooks may still change the document. `post` hooks run after the write commits.

`previous` is the document before the write, and is absent on a create.

### Helpers And Types

Export

- documentQueryHelper: The object a filter receives as `q`, for a query written in a model method. — Example: `import { documentQueryHelper as q } from "akanjs/document";`

- createDocumentId(now?): A new 24-character id that sorts by time, for a record whose id you need before it is saved.

- DatabaseRegistry.getDatabase(refName): A module's `doc`, `model` and `filter` classes. Throws unless `{ allowEmpty: true }`.

Types

Type

- DataInputOf<Input, Doc>: What `create<Model>` and `_preCreate` take.

- Doc<T>, Mdl<Doc, Raw>: A loaded document of model `T`, and the table facade.

- ListQueryOption, FindQueryOption: The read options above.

- UpdateResult: `{ acknowledged, matchedCount, modifiedCount, upsertedId? }`

- UpdateChain<Doc>: What `update<Filter>(…)` returns: call `.set(patch, { touch? })` on it.

- FilterCls, FilterInstance, ExtractQuery, ExtractSort: The types of a filter class, its declaration, its queries and its sort keys.

### Errors

Each is an `AkanError` with a `code`. Tell them apart by code, as in `AkanError.is(error, "documentNotFound")`, not by message.

Error

Status

Thrown when

- `NoDocumentError` — 404 — A `get` or `pick` found nothing. After a by-id read, `error.lookup` holds the refName and id.

- `FilterQueryError` — 400 — A caller named a query the filter does not declare, or gave an argument it cannot take.

- `DocumentQueryError` — 500 — A query node is malformed, or cannot be checked in memory for a live slice.

- `DocumentDeclarationError` — at boot — A filter, model or registry entry is declared wrong. The message names it.

Error Codes

Every code, with the text its key shows a user.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Respect server/client subpath boundaries when importing Akan APIs.

