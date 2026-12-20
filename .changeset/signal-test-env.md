---
"akanjs": minor
---

`configureSignalTest({ env })` lays server options over the target's testing env, so a signal test file names the options its server must boot with instead of expecting them in a gitignored env file: `configureSignalTest({ env: { mailer: { … } } })` at the top of the file, before the first fetch. Several calls merge their `env` key by key. `SignalTestOptions` gains the optional `env`; no upgrade step is needed.
