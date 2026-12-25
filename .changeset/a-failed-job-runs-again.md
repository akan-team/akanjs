---
"akanjs": patch
---

`bun main.js ops jobs` shows the queue's failed jobs in a built app: `list` counts the jobs of every `process`,
`list <name>` shows id, time, runs and error of those that failed for good, `rerun <name> <id>` puts one back in the
queue with all its attempts, and `drop <name> <id>` forgets it. The arguments show only with `--args`.

API-compatible: `QueueAdaptor` takes the optional `failedJobs`, `rerunFailed` and `dropFailed`, with the type
`FailedJob`, and a server has `jobQueue()`. With a queue adaptor of your own that lacks them the command says so.
