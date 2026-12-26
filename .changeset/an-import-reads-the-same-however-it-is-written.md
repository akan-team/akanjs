---
"@akanjs/cli": patch
"@akanjs/devkit": patch
"@akanjs/language": patch
---

An import or an export written in a less common form is now read as every other one. Until now a comment inside a list,
two statements on one line, `export * as`, a renamed name or single quotes could lead to a wrong result:

- **A `.ts` file with a generic arrow function**, such as `<T>(value: T) => …`: nothing it imports was followed, so a
  client component or a Tailwind class that a page reached only through it was missing.
- **A page's components.** In a file with a branch on `process.env.AKAN_PUBLIC_RENDER_ENV`, a component imported as
  `import "./Aside"` was left out of the page when the import stood behind another on its line or held a comment. So was
  a `"use client"` file of hooks with an `export *` on the same line as another export.
- **A page's size.** `import { /* … */ Memo } from "…"` loaded all of `Memo` where the page shows only `Memo.Zone.View`.
- **A page's texts and data.** A page that shows `Signal` or `Constant` of `akanjs/ui` through a re-export, an
  `import * as` or an `import()` could lack the texts of other modules. A page that takes `fetch` from a file passing the
  server barrel's on could hand a client component a model whose code was not loaded.
- **Route files.** `export const { head } = …` and `export * as head from "…"` beside `page()` did nothing. They are
  refused, as `export const head` is.
- **`akan add-field`, `add-enum-field` and `add-mutation`.** They could import a name a second time, or leave it out
  when a comment or a type import already named it, and `add-field` refused an `Int` in a file with single quotes.
- **`akan sync`.** In a file with a syntax error, `import dayjs, { type Dayjs } from "dayjs"` counted as a type alone,
  so `dayjs` moved to the development dependencies.
- **`akan verify`.** `import { useState as useLocal }` in a server file is reported like `import { useState }`, and a
  name of your own that you import as `st` is not.
- **`akan quality scan`.** A component exported with `export default Card;` is no longer called one the file does not
  export, and the note on pages that load the whole client runtime leaves out a page that imports another component of
  the same `index.ts`.
- **The editor extension.** An `export *` in a comment no longer hides where a guard is declared.
