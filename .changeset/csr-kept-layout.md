---
"akanjs": minor
---

A layout can keep: `layout().config({ keep: true })`. In a native app the pages under it that turn without a transition (`transition: "none"`, a tab bar's pages) are then drawn under one instance of that layout and of the layouts above it, instead of one instance per page.

In a native app each page of the stack draws its own chain of layouts, so five tabs under one layout held five headers, docks and tab bars, sent the layout's reads five times and built its elements five times. Measured on a production app on a Galaxy S23, with its home layout keeping: the main thread was blocked 101 to 104ms over five tab revisits where it had been 202 to 209ms, and 212 to 242ms over five first visits where it had been 317 to 359ms; the first visits sent 122 requests for 143, and the document held 4,268 elements for 5,578. On the web nothing changes: a layout there already outlives its pages.

A layout that keeps runs its render once for the pages under it, as on the web, so what it draws by the path (a bar shown on some tabs, a section hidden on one) belongs in a component that reads `usePage()`, which follows the page on screen. A page that slides in (`stack`, `bottomUp`, and the rest) keeps a container and a chain of its own, so a pushed screen still moves with its own header. `keep` is read off the layout it is set on and is not inherited by the layouts and pages under it. Layouts that keep can nest: one under another has an instance per instance of the one above.

A component under a layout that keeps reads that layout's path and activity through `usePathCtx()`, `usePage()`, `usePageActivity()` and `usePageFocusEffect()` as before. Code that reads `pathContext` or `pageActivityContext` with `useContext` directly keeps working in a page; in a layout that keeps, use those hooks, or `usePageActivityState()`, since such a layout hands its values down in `keptPathContext` and `keptPageActivityContext` (a second provider of the same context would redraw every reader in the pages under it at each turn).

Upgrading needs no step: without `keep` every page draws its layouts as before.
