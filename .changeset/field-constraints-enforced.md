---
"akanjs": minor
---

The field options `min`, `max`, `minlength`, `maxlength` and `type: "email"` are now enforced on the server. Until
now they only fed the schema docs and `sampleOf()`, so **a request that passed before can be refused after
upgrading**. With `satisfaction: field(Int, { min: 1, max: 5 })`, a body carrying `satisfaction: 9` used to be
stored and now answers 400 `invalidInput` with `Invalid input at data.satisfaction: expected at most 5`.

- Where: every endpoint, slice and MCP argument typed as a model input or a scalar, checked by `InputParser` before
  the handler runs. A `null` on an optional field skips the limits and an update is checked only on the fields it
  carries. Values server code writes itself, plain endpoint arguments (`.body("password", String)`) and fields
  outside the input model are not checked.
- What each option means: `min`/`max` bound an `Int` or `Float`, bounds included. `minlength`/`maxlength` count the
  characters of a `String` field; on a list field they count the items of the list (each nested list too) and never
  the characters of an item. `type: "email"` refuses a string without exactly one `@`, a dotted domain, or with
  whitespace; `user+tag@example.com` passes. `type: "password"` and `type: "url"` still check nothing.
- In the browser `purify` applies the same check through the shared `fieldValueExpectation` and `fieldListExpectation` (`akanjs/constant`), so a form
  outside a limit is no longer sent. Before, it checked only the item count of a list.
- JSON schema: a request schema (`JsonSchemaBuilder.model`, the MCP tool input schemas, the OpenAPI `<Model>Input`
  and scalar schemas) now carries `minimum`/`maximum`, `minLength`/`maxLength`, `minItems`/`maxItems` and
  `format: "email"`. Response schemas (`readable: true`, and the OpenAPI object/full/light/insight shapes) leave
  them out; `constraints: true | false` on `JsonSchemaModelOptions` overrides either way. A client that validates
  requests against the published schema will now refuse out-of-range values itself.
- `sampleOf()` samples inside `minlength`/`maxlength` (string length, list item count), so a sample still passes.

When upgrading, look for fields that set these options and for callers, seeds and fixtures that send values outside
them; widen the option or fix the data. A limit that was only meant as documentation belongs in `meta`.

Removed exports, none of which had a caller: the `PurifyFuncV2` type (`akanjs/constant`), `ConstantRegistry.isObject`,
`DocumentSchema.hook` and the `DocumentHookName` type (use `pre`/`post`), and `getAkanHmrPhase`, `isAkanHmrApplying`
and the `AkanHmrPhase` type (`akanjs/common`), which had answered `null`/`false` since the dev client stopped setting
the phase.
