---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`save({ refuseOverwrite: ["status"] })` also refuses when a field the change only read has changed

`refuseOverwrite: true` compares the fields a save changes. A method that checks one field and changes another was still
let through: an item could be added to an order because it was a draft, while another request placed that order.

```ts
return await order.addItem(product, quantity).save({ refuseOverwrite: ["status"] });
```

The save is refused with the same 409 `base.error.changedMeanwhile`, `data.field` names the field, and nothing is
written. A field the document was not read with cannot be named: the save throws before it writes.

API-compatible: `refuseOverwrite` of `DocumentSaveOptions` takes field names beside a boolean.
