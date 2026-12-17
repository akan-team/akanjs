---
"akanjs": minor
---

A widget or Live Activity template can draw a picture: `w.image("logo", { frame: { width: 24, height: 24 } })` shows
the PNG the app lists under `native.widgets.images` (`images: { logo: "public/widget-logo.png" }`), which the iOS
build copies into the widget extension, since a template is data and the page cannot send a picture with it. A name
takes letters, digits, `-` and `_`, the path must be a `.png`, and a missing file stops the build. Android draws
nothing for the node, as for any node it does not know. Both are additions: no upgrade step is needed.

A `weight` now reaches the Dynamic Island. iOS drops a weight given inside `Font.system(_:design:weight:)` there, so
an island's text came out regular whatever the template said; the renderer now sets it with `.fontWeight()`, which
the lock screen and home screen widgets honour too.
