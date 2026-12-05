---
"akanjs": patch
---

perf(store): a store reached through several roots is registered once, and a root's prototype is no longer filled

A lib's root store is merged into every root above it, so an app's start registered the same stores many times over:
an app of 197 stores over nine libs merged the equivalent of 808 and added 423 to the instance. `StoreRegistry.merge`
now takes each store once, where it appears last in the roots it is handed (merged again there, it overwrote everything
its earlier turns had written, so the root that comes out is the same), and `StoreInstance.addStore` leaves what an
earlier root already brought as it stands: its initializers are not run again, and its `use` accessors, `do` actions
and slices are not rebuilt unless a later root overrides an action they hand on.

A merged root's prototype is left empty. The instance runs actions from the root's action table, bound to its own
context, and nothing in akanjs calls a method off a root; copying every store's generated methods onto it was the
largest single piece of the registration. Code that built a root with `new` to call an action on it has to go through
`st.do` instead, which is the only way those actions ever had a store to act on.
