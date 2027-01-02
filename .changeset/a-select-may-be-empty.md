---
"akanjs": patch
---

A `<Select nullable>` takes an enum class for a value that may be `null`. `<Select nullable value={category} options={cnst.ProductCategory} onChange={setCategory} />` was refused by TypeScript as soon as `category` could be `null` or `undefined`, though it worked when it ran and a plain list of the same values was taken. A filter that starts out empty needed a cast.

An enum of other values is refused as before.

API-compatible: `options` takes everything it took, and an enum class without the empty value as well.
