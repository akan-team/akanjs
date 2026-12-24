---
"akanjs": patch
---

What a person does on a server-rendered page before its client code runs is no longer lost. On a slow phone connection
that is one to two seconds in which a button did nothing.

- The last press on each control runs once the page is live. A link still works at once and does not count twice.
- `onChange` runs for a field that was typed in, ticked or picked, so the state behind it matches the screen.
- A form with `onSubmit` and no `action` is submitted then. Until now the browser submitted it by itself: the page
  loaded again with the typed values in its URL.

A replayed press is no user gesture to the browser, which may refuse a file picker, a popup or a clipboard write it asks
for. A browser test that clicked again because the first click was lost now counts two clicks.
