---
"akanjs": patch
---

In an app, what the visitor asks for while a back is on its way is made once that back has landed:

- The page being left, pressed again, opens again. The press was lost.
- The page the back leads to, pressed, is not put in the stack a second time.
- A page that writes its own address with `shallow` as it leaves no longer calls the back off.
