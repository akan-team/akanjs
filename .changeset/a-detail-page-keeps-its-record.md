---
"akanjs": patch
---

In an app, and on a page the browser draws (`?csr=true`), a detail page keeps its own record under the pages opened over it. Where a page drew a record with `Load.View` and somebody went on to another record of the same model, to a new form, or to a list whose dialog opened another one, the page below took that record over, or went blank. It was in sight during the swipe back and stayed so, and its buttons changed the other record. Now the page shows its own record all along, with what was saved over it meanwhile. If records of the model were written on the pages over it, it reads its own again on the way back, as a server-drawn page does. A dialog or a form that was left open on the page is still open on the way back. Nothing changes for a server-drawn page, which is drawn anew on the way back.
