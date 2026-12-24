---
"@akanjs/devkit": patch
---

More of what a store or a page writes is read by the build, so a page keeps loading only its own modules without a
rewrite. A patch handed to a store's own `this.set(patch)` counts as readable when its type or its value is an object:
a parameter typed `{ … }` or `Partial<…>`, a rest element, a const object. A patch typed with its keys is read through
`st.set(patch)` too. A computed key is read from its type: `key: "a" | "b"`, `keyof` a written type,
`(typeof keys)[number]`, or the loop variable of `for (const key of ["a", "b"] as const)`. A type imported from another
file still names nothing, and the message now says what to write instead.
