---
"akanjs": patch
---

`Link.Lang` and `Link.Close` work without a mouse. Both were drawn as plain text that answers a click, so the Tab key went past them, Enter did nothing, and a screen reader did not say that there is anything to press: on a site whose only language switch is `Link.Lang`, a visitor with a keyboard could not change the language. They now take the focus, are announced as buttons, and answer Enter and Space. They look and take up space as before.
