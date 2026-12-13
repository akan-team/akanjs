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
