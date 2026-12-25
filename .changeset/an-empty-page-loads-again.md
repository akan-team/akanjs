---
"akanjs": patch
---

A page that went blank because one of its scripts did not arrive loads itself again. A server being replaced that answered
502, or a phone that lost its connection for a moment, left the page empty until the person reloaded it. The page now asks
for the script until the server answers, with waits from one to fifteen seconds, and then reloads, at most three times per
script and tab. A page that still shows something is left alone as before.
