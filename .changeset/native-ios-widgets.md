---
"akanjs": minor
"@akanjs/native": minor
---

feat(native): iOS home screen and lock screen widgets from a view tree the page stores

A native target can now declare `widgets` in `akan.config.ts`. The iOS build adds a widget extension (`PlugIns/Widgets.appex`) to the app, offering each kind in the widget gallery. The page draws a kind with the `widget` plugin (`akanjs/client/native/widget`): `setTemplate(kind, template)` stores a view tree built with `w.vstack`, `w.text`, `w.progress`, `w.gauge`, `w.timer` and the rest, one per size or a `default`; `setData(kind, data)` stores the values its `{{path}}` texts and bindings read. Either call redraws the kind's widgets, and a template the renderer does not accept is refused with `INVALID_ARGS` naming the path of the problem.

```ts
native: { widgets: { kinds: [{ id: "order", name: "Order", families: ["small", "circular", "rectangular"] }] } }
```

- The app and the extension share the App Group `widgets.appGroup`, by default `group.<appId>`, so a debug build keeps its own data. A device build needs the group on both App IDs (`<appId>` and `<appId>.widgets`) and a profile for the extension, given as `signing.widgetsProvisioningProfile` or `AKAN_NATIVE_IOS_WIDGETS_PROFILE`.
- At most ten kinds; the sizes are `small`, `medium`, `large` (home screen) and `circular`, `rectangular`, `inline` (lock screen).
- A node of a type an older extension does not know draws nothing, so a page that ships a newer tree over the air leaves an older binary's widgets readable.

Upgrading needs no step: an app without `widgets` builds as before, without the extension or the plugin.
