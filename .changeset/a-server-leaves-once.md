---
"akanjs": patch
---

A server that is told to stop twice, by two signals or by a signal and its gateway, calls every `exit` listener again.
If one of the listeners let waiting work run, the second stop ended the process from inside it, and the listeners after
it were skipped without a word: an app's own, and the one that ends an `AppWorker` the app had not stopped itself.
`drainMicrotasks` of `bun:jsc` lets waiting work run; reading or writing a file, SQLite, logging and running a program
to its end do not.
