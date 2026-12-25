---
"akanjs": patch
---

`libs/util` sends mail with nodemailer 10.6.7. Versions before it could deliver a malformed address to another domain than
the one an app had checked. The mail service of `libs/util` takes one bare address only, so this concerns an app that
calls nodemailer itself: raise it there too.
