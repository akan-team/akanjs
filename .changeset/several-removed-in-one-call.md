---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`this.remove<Model>Many(ids)` removes several documents as `remove<Model>(id)` removes one

```ts
async removeOrders(orderIds: string[]) {
  return await this.removeOrderMany(orderIds);
}
```

A list with checkboxes had no way to remove what was chosen: a removal by query runs no hook and no cascade, and one
`remove<Model>` per id is refused by `akan verify` as a call per item. Now one call runs the hooks and the cascade of
every document, tells the live lists of each, and answers the removed documents in the order of `ids`.

- It is one transaction: all of them go, or none. Inside `this.transaction()` it joins that one.
- An id that is missing or already removed throws what `remove<Model>` throws for it, and nothing is removed. An id
  given twice counts once, and an empty list answers an empty list.
- Every `_preRemove` runs before the rows are written, every `_postRemove` and cascade after it and before the commit.

A service that already has its own `remove<Model>Many` keeps it.

API-breaking: a service whose own `remove<Model>Many` takes other arguments no longer typechecks; give that method
another name. It runs as before until then.
