---
"akanjs": patch
---

A page that is compressed while it is written reaches the browser much sooner from a busy server. Every piece React
wrote was a job of its own on the compressor's threads, and the answer to each waited for the server's loop to come
round, so a document written in ten pieces was ten rounds behind its last one. What was written in one go is now
compressed in one go. With a loop that is busy for 100 ms a round, the last byte of a 180 KB document left 1.2 s after
the page was done, and now leaves after 0.35 s. The bytes sent are the same, and the first part of a page still leaves
before its last is ready.
