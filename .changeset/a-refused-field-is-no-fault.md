---
"akanjs": patch
---

fix(server): a field its `Load.*` shows as refused is a warning in the log, and never reaches the error reporter

Of a page that hands `fetch.view<Model>(id)`, `fetch.edit<Model>(id)` or `fetch.init<Model>In<Slice>()` to its `Load.*`, as the generated pages do, every old link to a removed record wrote an `error` line and called `setErrorReporter`, though the API had answered a 404 and the page a 200 with the notice in the field's place. A refusal under 500 is now one `warn` line, `[rsc] read refused`, and the reporter is not called, as for the API itself. A field that fails with a 5xx, one whose read ran out of time or met a proxy's page in place of the answer, and a page that awaits the read and fails with it, are logged and reported as before.
