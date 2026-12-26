---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

`add-mutation`, the task sample of a new workspace, the docs and the agent guides now save a checked status, a stock or a
list with `{ refuseOverwrite: true }`. With the plain `save()` they had, two requests at the same moment were both
answered as done while the later one replaced the other: an order could be processed and canceled at once, and a stock
counted one of two sales. Now the later request is refused with a 409 `base.error.changedMeanwhile` and writes nothing.

Your own code is not changed. Where a service method loads a document, calls a method that checks a status or adds to a
count or a list, and saves, write `save({ refuseOverwrite: true })`.

`base.error.changedMeanwhile` says that a field was changed meanwhile and to try again, which fits a button and an API
caller. A form saved with `refuseOverwrite` is refused with the new `base.error.changedWhileEditing`, which says that
saving again replaces the other value.

API-compatible: `base.error.changedWhileEditing` is a new key of the base dictionary.
