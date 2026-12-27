---
"akanjs": patch
---

`background.run` takes the same arguments from `akanjs/client/native/background` as from `akanjs/client`: a kind and a
schedule's name, or a kind and an event. The plugin's one took an object alone, `{ kind, name }`, and goes on taking it. A
call with other arguments, such as a schedule without its name, is refused with a message that shows the right one;
before, it answered `failed` and did not say why.

API-compatible: `background.run` of `akanjs/client/native/background` also takes `(kind, event)`.
