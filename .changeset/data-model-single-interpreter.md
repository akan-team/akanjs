---
"akanjs": minor
---

`type: "email"` on a field now accepts every address with one `@`, a dotted domain and no whitespace, so
`user+tag@example.com` and `me@studio.photography` pass. The first release of the enforced field options checked the
preset with `isEmail` (`akanjs/common`), which refuses a `+` in the local part and a top-level domain over 8 letters;
`isEmail` itself is unchanged. Nothing to do when upgrading.

The shared admin module's `setAdminPassword` refuses a password shorter than the `minlength: 8` on
`AdminObject.password` with `admin.error.passwordTooShort`. The option was declared but the endpoint takes the
password as a plain `String` argument, which the field options do not reach. The root admin password read from env at
boot is not checked. A script or test that sets a shorter admin password has to use a longer one.

Removed export: the `QueryFieldMap` type (`akanjs/document`). `DocumentQueryEvaluator` takes a model's field object
(`Model[FIELD_META]`, the `FieldObject` type of `akanjs/constant`) instead; a hand-built
`{ tags: { getProps: () => ({ isArray: true }) } }` no longer type-checks.

A primitive scalar can declare `static isWireValue(value)` beside `static jsonSchema`: the JSON type check `InputParser`
runs before `parseValue`. The built-in scalars now declare both, and `ID.pattern` holds the 24-hex pattern. `st.tool`
accepts any scalar that declares the two, where it used to accept only String, ID, Int, Float, Boolean and Date.

Moved statics. `SignalContext.resolveReturn` and `SignalContext.loadNested` are now `ReturnResolver.resolveReturn` and
`ReturnResolver.loadNested` (`akanjs/signal`); `signalContext` is optional there and defaults to `null`.
`FetchClient.getBaseEndpoint`, `FetchClient.getEndpointFromSlice` and `FetchClient.paginationArgs` are now
`GeneratedEndpoints.crud`, `GeneratedEndpoints.slice` and `GeneratedEndpoints.paginationArgs` (`akanjs/fetch`). Rename
the calls; arguments and results are unchanged. `HttpExecutionContext` and `WebSocketExecutionContext` keep their
`akanjs/signal` exports.

New exports, nothing to change when upgrading. `akanjs/common`: `crudEndpointsOf(refName)` names the five generated
endpoints of a model (key, verb, type, return and arguments) and `slicePageArgs` a list endpoint's page arguments; the
server mount, the client's synthesized endpoints, the base signal dictionary and the MCP verb lookup read them.
`akanjs/constant`: `serializeValue` and `deserializeValue`, which `ConstantRegistry.serialize` and
`ConstantRegistry.deserialize` now call; `FieldPlan.find(model)` and `plan.entryOf(key)`; a `FieldPlanEntry` also
carries `isClass`, `isMap`, `arrDepth`, `of` and `visual`. `maskFieldsOf` returns the model's `FieldObject`.
`akanjs/document`: `operatorShorthandOf(value)` reads `{ gte: 1, exists: false }` as operator nodes.
