---
"akanjs": patch
---

`Image` in a CSR bundle, as in a phone app, cuts a picture to its box like the same page on the web. It lacked the
`object-cover` of the server-rendered one, so a wide picture in a square box was squeezed. A class of your own, such as
`object-contain` or `object-fill`, still wins.
