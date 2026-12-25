---
"akanjs": patch
---

In `libs/shared`, the error of `executeCommand` and `executeCommandStream` names the program that failed or ran out of
time instead of the whole command, so what a command line holds stays out of the logs. `stdout` and `stderr` stay on the
error. A command that could not start no longer leaves its timeout running.

The English message after an account is deleted read "Leaved"; it says "Your account has been deleted."
