---
"akanjs": minor
"@akanjs/devkit": patch
---

An SSR page no longer goes blank for a moment after it loads. Right after hydration, the location sync wrote the
same query again as a new object, and a client component in a layout that redrew for it, a context provider
included, threw away the server HTML of the page below it while that page was still hydrating. `ShellState.set` now
compares values, not references, and keeps the object it already holds when a value is equal; `akanjs/store`'s
mirror of the shell does the same, in both directions. `ShellState`'s `path` starts from the address bar, without
the locale, as `pathname` already did, instead of `/`.

`usePageLocation()` no longer redraws when the shell's location changes on a page that does not read it: a CSR page
reads only its own location, and an SSR page reads the shell's query only once it has moved off the one the
document loaded with.

`ShellState.useSelect(pick)` is new: it redraws only when the value `pick` reads changes. `pick` must return a
value it found in the state, never a new one. No upgrade step is needed. A server-rendered component that renders
`st.use.path()` into its markup now sees the real path during hydration while the server rendered `/`, as
`st.use.pathname()` already did; read the location with `usePage()` or `usePageLocation()` there instead.

The `ssr` agent rule gains one line: a client component a `_layout.tsx` wraps around the page memoizes its provider
`value` and sets no state on mount, because either drops the page's server HTML while it hydrates.
