---
"akanjs": patch
---

An endpoint refuses an argument that is none of its type, also where the argument stands alone. An `Int` or a `Float` took an empty text and an empty list as `0`, and `true` as `1`: a price sent from an empty box was stored as free. A `String` took an object and stored `[object Object]`, which an AI agent that wrapped a text in an object was told had gone well. The same values inside a model's input were refused already. They now answer 400 `base.error.invalidArgument`, over HTTP, a socket and MCP alike. So does a value a `Date` read out of a list.

Text that spells the value is read as before, such as `"5"` for an `Int`, and a number or `true` for a `String`. A caller that sent an empty text for a number it did not know leaves the argument out, or sends `null`, where it is nullable.
