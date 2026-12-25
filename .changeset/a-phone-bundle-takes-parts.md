---
"@akanjs/devkit": patch
---

A phone or desktop app, and a web app served as CSR, starts with the components its first screens name, not with every
one an object holds.

- `Memo.Zone.View`, `<Field.Text />` and `const { Util } = Memo` bring the file that declares the member, as they have in
  a server-rendered page and under `akan start`. One text field used to bring every field, the date and relation ones
  among them. Your code does not change.
- The rest loads with the page that draws it, so the app reads more, smaller files. A part no page names is not in the
  app any more, and what its file does when it loads does not run: a file that needs a dayjs plugin or a global another
  file sets up imports that file.
- As before, an object is taken apart only where its own file does nothing at load but declare names, and only in files
  that write the member out. `akan quality runtime` lists the objects that are kept whole, with the reason.
