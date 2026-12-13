---
"akanjs": minor
---

`akanjs/store` no longer re-exports the agent runtime or the store name helpers it kept for one minor. Import
`AgentBridge`, `AgentContext`, `AgentCursor`, `AgentPrompts`, `AgentVisual`, `AgentVisualOption`,
`databaseStateModelTypes`, `ensureStoreSurface`, `ScreenFlash`, `ScreenImage`, `ScreenImageView`, `ScreenReader`,
`ScreenReadOptions`, `ScreenSettle`, `ScreenSettleOptions`, `ScreenTarget`, `SerializedStoreState`, `StoreCatalogue`,
`StoreSurface` and `StoreSurfaceSource` from `akanjs/store/agent`, and `databaseStateNames` and `formSetterNames` from
`akanjs/common`.

The source `package.json` of `akanjs` names each subpath export as one path string instead of an object repeating
the same path under `import`, `types` and `default`. The published package is unchanged: its build still writes the
`types`/`import`/`default` object for each entry.

`ConstantField` takes its kind flags as one `FieldFlags` object type parameter
(`ConstantField<FieldType, Value, FieldValue, MapValue, Flags, Metadata>`) instead of eight positional booleans, and
reads them from `_flags`; the `_isRelation`, `_isEnum`, `_isPrimitive`, `_isScalar`, `_isHidden`, `_isSecret` and
`_isMap` members are gone. `ConstantStatics` likewise takes one key-channel object
(`ConstantStatics<Schema, OwnSchema, OwnFieldObj, Keys, ModelType>`) in place of eight key parameters. What `via()`
and `field()` infer for a model is unchanged; only code that spelled these type parameters out positionally needs
updating, for example `ConstantField<"resolve", infer Value>` and `Field["nullable"]` in place of a fifth `infer
Nullable`.

Failures in `akanjs/constant`, `akanjs/document` and `akanjs/fetch` now carry a code: `ConstantDeclarationError`
(a model, cascade, text-role or registry declaration that cannot work), `ConstantValueError` (a value `purify` or
`serialize` refuses), `DocumentDeclarationError`, `DocumentQueryError` (`invalidQuery`, `unevaluableQuery`, matching
the `invalidQuery` the SQL store already threw) and `FetchClientError`. Messages are unchanged, so a check on the
message still matches; branch on `error.code` or `<Class>.is(error)` instead. A missing required argument in a
request body is now a `requiredArgument` error with status 400. The `errorCodes` guideline lists every new code.

There is one breakpoint vocabulary, Tailwind's (`base`, `sm` 640px, `md` 768px, `lg` 1024px, `xl` 1280px, `2xl`
1536px). `Responsive` and `responsiveWidths` are removed from `akanjs/constant` (their `xs`…`xl` names meant 576px to
1200px), and `libs/util` no longer declares its own `Responsive`. `st.use.responsive()` now holds an
`InsetBreakpoint` from `akanjs/client`, worked out by the new `breakpointAt(widthPx)`. A `Table` column's
`responsive` and its `showHeader` list take those names: below 640px is `base` rather than `xs`, and a list that
should keep showing on the widest screens names `2xl` too, as `DataColumn.responsive` now does (`md` and up).

`akanjs/webkit` no longer exports the CSR router's internal hooks `useLocation`, `useHistory` and `useCsrValues`;
navigate with `router` from `akanjs/client`. `AkanFrameCssVars` and `AkanFrameCssVarName` are now exported from
`akanjs/client`.
