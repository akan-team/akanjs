---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

fix: the `add-slice` workflow leaves a module that passes `akan verify`, and the scaffolds refuse what no model can hold

The `add-slice` workflow wrote the service query and the signal, and left the slice's texts in the dictionary to you, so the next
`akan verify` always failed. It now writes them too. Where the document's Filter already has a query of that name, the
slice reads it, arguments included. Before, a second `query<Name>()` of the same name was written into the service, which
did not compile.

- `add-field` refuses `Binary` and `ImageResult`, which no model stores, and `Map` without the type of its values. The
  server refused to start with such a field.
- `add-field` refuses a type that points back at its own model, as `Post` on `post`, or `Reply` on `post` where a reply
  already holds a post. It says how to hold the id instead. Before, both files stopped compiling.
- `add-field`, `add-enum-field`, `create-ui` and the other scaffold commands end with exit code 1 when they refuse or
  fail. They printed the error and ended with 0.
- A default for `Int` too large to be held exactly is refused, and `007` is written as `7`.
- A value named twice in `--values` of `add-enum-field` is written once.
- The `add-mutation` workflow refuses names that come down to `constructor()`, `toString()` or `then()` on the document.
