---
"akanjs": patch
---

A toast sent in the first two seconds after a page loads is shown. `msg.success(…)` and its siblings did nothing until
then, so a quick press gave no answer, and a message sent from an effect as the page opened never appeared. Error toasts
of store actions, which waited out those two seconds, appear at once too.
