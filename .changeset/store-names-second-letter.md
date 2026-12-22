---
"akanjs": patch
---

A module or an app whose name has a digit or a capital as its second letter (`s3File`, `eBook`, `p4check`) typechecks.
Its store did not fit `StoreRegistry.register`, so the generated `lib/st.ts` failed `akan verify`.

