---
"akanjs": patch
---

A `default` function runs for every new form. In three places the next form still repeated what it gave, so two records
made in one tab could share a code or a moment:

- after a page opened by `Load.Edit`, or a button of `Model.NewWrapper` with `setDefault`, had been saved: in the blank
  form after the save and in every `new<Model>()` after it
- after an updater wrote a field of `default<Model>`, as in `this.set((state) => { state.defaultVisit.title = "…" })`
- inside an embedded value given in part, as in `init<Model>({ default: { stay: { room } } })`

What you name stays: a value in the seed, in `init<Model>(…, { default })`, or one the updater wrote. A model you hand
over whole, as a seed or as `default<Model>` itself, stays whole, with what its functions gave as you made it.
