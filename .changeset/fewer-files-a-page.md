---
"akanjs": patch
"@akanjs/devkit": patch
---

A page of a production build loads fewer files, and by this step none loads a byte more. The median page went from 44
files to 32 in a small app, from 41 to 35 on this site and from 60 to 41 in a large app.

- The small files of the framework's own runtime that the same pages load are joined, as an app's already were, into as
  many files as they need. It used to be one at most.
- An app's code is no longer joined with a common piece, such as `Load.Units`, that other pages open later, unless it is
  next to nothing: those pages used to load that code along with the piece.
- When `akan build` weighs a page's split runtime against the whole one, each file counts as 1 KB more, so a split that
  saves a few bytes and adds files is not kept.
