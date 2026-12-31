---
"akanjs": patch
---

While you develop, a record copied with a spread says which dates it lost. `{ ...record }` leaves every `Date` field out, and `new cnst.User().set({ ...user, name })` then held the empty date, shown as 1 January 1970, without a word from TypeScript or the console. The console now names the model and the field once, and the way that keeps them: `new cnst.User().set(user).set({ name })`. A production build says nothing.
