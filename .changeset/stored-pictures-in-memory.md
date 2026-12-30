---
"akanjs": patch
---

`Image` shrinks pictures of the app's own storage with less memory where many are asked for at once. Each request still sees whether the stored picture is the one its shrunk copy was made of, now while the bytes pass, without keeping them. A picture is in memory whole only while it is shrunk or among the next two, so a gallery of new photos takes the memory of a few. One whose storage brings nothing for the `fetchTimeoutMs` of `images` (7 seconds) is left to the browser, which asks for the file itself.
