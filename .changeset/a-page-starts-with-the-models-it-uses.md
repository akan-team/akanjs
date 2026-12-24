---
"akanjs": patch
---

A page starts with the models it uses, not with every model of the app:

- In a browser a constant class reads its field declaration when something first needs its fields, and a store generates
  what comes from its model (its state, form setters, list and save actions, slices) when one of those names is first
  read, written or called, by a component, by another store's action or through `super`. A store's own state and methods
  are there from the start. Nothing changes in what is written, in a type or in the order stores win a name by.
- A made-up app of 150 models of 15 fields and two slices starts these in 169 ms instead of 1,032 ms in Chromium with the
  CPU six times slower, and holds 7 MB instead of 24 MB after it.
- The server still reads every declaration as it is declared and refuses a wrong one there. Its checks, of clashing model
  names, of `text` and `cascade` fields and of types that cannot be stored, are no longer part of a page's bundle.
- An app that keeps a library's model store under its own (`store(sig.user, …, SharedUserStore)`) generates that one at
  the start, as before.
- `Object.keys` of `st.do`, `st.use` and `st.slice` lists the names in use so far, a store's own before its generated
  ones. `Object.keys(st.get())`, or a spread of it, lists all of them, and generates every store to do so.
