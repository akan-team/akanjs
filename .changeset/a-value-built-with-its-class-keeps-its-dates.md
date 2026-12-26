---
"akanjs": patch
---

A value built with its class keeps its dates when it is stored: `doc.set({ span: new cnst.VisitSpan({ from, until }) })`
wrote a required date as the last millisecond of 1969 and left an optional one empty, without a word. The same went for
`create`, for an update by query that sets the value or pushes it to a list, and for an upsert that writes into the object
its filter names; a filter that compares with such an object found nothing. A whole record built with its class,
`new cnst.VisitInput({ ... })`, is taken as well, where it was refused as missing its date.

A row written that way before holds no date to bring back: look for `-1` in required date fields of value objects.

API-compatible: no declaration changes.
