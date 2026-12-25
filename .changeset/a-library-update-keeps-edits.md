---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`akan update-library <lib>` brings a newer Akan.js release into `libs/util` or `libs/shared` and keeps the edits made to
the copy. What the notes of this release say about the two reaches your copies that way: run it for `util`, then for
`shared`. Git merges the two releases into it: a line both changed is a conflict, listed, with exit code 1. The result is
staged and not committed, where `akan install-library` commits. `--to` names another release than the installed `akanjs`,
and `--from` the release of a copy without a stamp.

`akan install-library` no longer replaces a copy that was edited, committed or not, unless `--overwrite` is given. It
also removes the files the release dropped, which it used to leave behind, and names them. A file git ignores is left as
it is.

`akan library-status` and the last line of `akan update` name the libraries that are of an older release than `akanjs`.
A checkout with CRLF line endings reads `clean`, and so does a copy whose `akan.baseline.json` git begins or stops to
keep: that file records the code and is no edit of its own. The stamp in the library's `package.json` holds the whole
commit id and the version.
