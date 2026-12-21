---
"@akanjs/devkit": patch
---

`akan.service.call-in-loop` no longer counts a per-item call to another service's method when that method is synchronous (not `async`, no `Promise` return type) and reaches no service, model or generated query, like a Map read or a name check. Such a call is no round trip, and the rule already spared the service's own methods of this kind. Moving the code across services used to bring the finding back, and the only way out was moving the loop into the called service. An `async` method, or one that reaches a service, model or query, is still counted.
