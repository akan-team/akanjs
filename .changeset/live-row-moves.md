---
"akanjs": patch
---

A live list keeps its order as its rows change. A row whose sorted value changed went on standing at its old place, and
one a change lifted from a later page never came in, so a list sorted by last activity was right only after a reload. A
row is placed at once under a sort that `.live({ sort })` names; under any other the list is read again.
