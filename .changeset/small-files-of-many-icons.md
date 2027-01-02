---
"@akanjs/devkit": patch
---

An app with many icons loads them in fewer files again. Since 4.0.11 a page loads only the icons it draws, and each icon is a small file of its own until the build joins it with others. Where an app has many icons, too few were joined: one large app loaded more files than with 4.0.10, and a little more in all, at the start of its first page and again as its parts opened.

- The small files that only parts opened later share are joined, where such parts mostly load them together. They were left out of it altogether.
- A page may take along some small code it does not use where that saves requests. Larger shared code used that allowance up before the icons had their turn, so small files now have one of their own.

An app with few icons hardly changes. Nothing changes in how an app is written.
