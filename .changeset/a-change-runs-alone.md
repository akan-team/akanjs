---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`this.change<Model>(id, change)` changes one stored document, and two requests at once both count

```ts
async addStock(productId: string, count: number) {
  return await this.changeProduct(productId, (product) => product.addStock(count));
}
```

It loads the document, runs the function once and saves, and no other write to the row comes in between. The second of
two requests sees what the first one saved: both of two counts are added, and a check such as "only a draft can be
placed" meets the order as it is by then. The save hooks run as they do for `save()`, the `post` ones after the commit.

- The function returns the document it was given and does not await. Load what it needs before the call, and send a
  message after it. One that returns something else is refused, and nothing is written.
- It is a transaction. Inside `this.transaction()` it joins that one, and the row stays locked until it ends.
- `create<Model>`, `update<Model>`, `save()` and the query writes behave as before.

A service that already has its own `change<Model>` keeps it.

API-breaking: a service whose own `change<Model>` takes other arguments no longer typechecks; give that method another
name. It runs as before until then.
