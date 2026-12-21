---
"akanjs": minor
---

`Field.ToggleSelect` infers its item type from mapped `items` under TypeScript 7 as it does under TypeScript 6, so `items={list.map((value) => ({ label, value }))}` with a nullable form value takes `onChange={st.do.set<Field>On<Model>}` under `AKAN_TYPECHECKER=bun` too, where the item type had fallen back to `string | number | boolean | null`. `items` is now declared as `readonly (I | { label; value: I; disabled? })[] | EnumInstance<string, I>`, which accepts every array it accepted before; a setter of another item type is still refused. No upgrade step is needed.
