---
"akanjs": patch
---

An endpoint refuses an argument that is none of its type, also where the argument stands alone. An `Int` or a `Float` took an empty text and an empty list as `0`, and `true` as `1`: a price sent from an empty box was stored as free. A `String` took an object and stored `[object Object]`, which an AI agent that wrapped a text in an object was told had gone well. The same values inside a model's input were refused already. They now answer 400 `base.error.invalidArgument`, over HTTP, a socket and MCP alike. So does a value a `Date` read out of a list. An empty place in a list is refused with `base.error.requiredArgument`: `[1, null]` was stored as `[1, 0]`.

In a query and in a form with a file, an empty text is how a box left empty is sent, and there it now counts as left out: `?minPrice=` is `null`, where it was `0` for a number and a 400 for a date, a `Boolean` or a choice. Only an argument that is not nullable is refused, with `base.error.requiredArgument`. Text that spells the value is read as before, such as `"5"` for an `Int`, and so is a number or `true` for a `String`.

An app's own pages never sent such a value, as the client refuses it before it leaves. What another program sends is to be found in the server's log: search it for `invalidArgument`, or for `Invalid argument` where the call came over MCP, and the line names the endpoint, the argument and the type it expected.
