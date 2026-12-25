---
"akanjs": patch
---

`libs/util` installs the two parts of Firebase that browser push uses, `@firebase/app` and `@firebase/messaging`, in place of
the whole `firebase` package. An app with `util` and `shared` installs 633 packages where it installed 690, and 157 MB less.
What runs in the browser is the same code.

**If your workspace holds a copy of `libs/util`**, nothing changes until you take the new one. `akan install-library util`
then adds the two packages and leaves `firebase` in the root `package.json`:

- Your own code imports `firebase` (sign-in, Firestore): keep it.
- Nothing of yours does: `bun remove firebase`.

`akanjs` no longer names `firebase` as an optional peer. It never loaded it.
