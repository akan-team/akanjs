---
"akanjs": patch
---

Any key of a `Map` works in a path, in updates, filters, upserts and live lists alike.

```ts
votes: field(Map, { of: Int }),

await this.pollModel.updateOne({ id }, ({ inc }) => ({ [`votes.${option}`]: inc(1) }));
```

- An option called `a.b` was counted two levels deep, under `b` in `a`, where the document's own `Map` never found it. The
  rest of a path below a `Map` of single values, ids or lists is the key now.
- On SQLite a key that is empty was an error, and one with a `"` or a `[` landed under another name. On Postgres a key with
  a `?` was an error.
- In a `Map` of objects a dot still leads on into the object: `{ "prices.kr.amount": 3 }`. A path that asks an object for a
  field it does not declare, as `{ "prices.a.b": price }` with the key `a.b` does, is an `invalidQuery` error, in `unset`
  too. Change such an entry on the document, with `set("a.b", price)` on its `Map`, and then `save()` it.
- A number below a list field is a place in the list for a filter, a sort or a sum, on SQLite and in a live list as on
  Postgres: `{ "tags.0": "news" }`, `{ "places.1.city": "Busan" }`. SQLite had no value there, so it found nothing for these
  and every row for `{ "tags.0": null }`. Below a `Map` a number is the key, or a part of it, also where the `Map` holds
  lists. The docs name what each kind of path reaches, in a filter and in a write: "What A Path Reaches", under Querying.

**If your app writes keys that people or other systems choose** into a `Map` by such a path, values written until now stay
where they are and the path no longer finds them. A migration moves them. This one is for a `Map` of numbers; it adds up what
the old and the new place hold, and can run twice:

```ts
import { migration } from "akanjs/server";

const votesOf = (held: object, at?: string): [string, number][] =>
  Object.entries(held).flatMap(([key, value]) => {
    const name = Array.isArray(held) ? `${at}[${key}]` : at === undefined ? key : `${at}.${key}`;
    return typeof value === "number" ? [[name, value]] : votesOf(value ?? {}, name);
  });

export default migration("Count each vote under its whole key").apply(async ({ table }) => {
  await table("poll").rewrite(({ _doc }) => {
    if (!_doc.votes) return null;
    const votes = new Map<string, number>();
    for (const [key, count] of votesOf(_doc.votes)) votes.set(key, (votes.get(key) ?? 0) + count);
    return { votes: Object.fromEntries(votes) };
  });
});
```

Run it once no server of an earlier version is left, as those still write to the old place. SQLite kept a backslash before a
`"` in a key (`k\"q`), which this one does not take out. An index declared on a key with a dot in it, and on SQLite one on a
place in a list, is built again at the first start; no other index changes.

API-compatible: the methods of `SqlDialect` that take a path, and `DocumentQueryEvaluator.keyAt`, also take its names as a
list, in which a place in a list is a number. Nothing that calls them has to change.
