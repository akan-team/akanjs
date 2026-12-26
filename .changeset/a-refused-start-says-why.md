---
"akanjs": patch
"@akanjs/devkit": patch
---

A built server that cannot start for what was set or declared says why in one line and exits with 1. It printed several
lines of its minified bundle around the message, with a stack that led into Akan.js. This holds for a secret env value
that is not set, a missing `REDIS_URI`, a database mode or an environment the build does not carry, drivers that are not
installed, a folder it may not write, files kept on a disk the other servers cannot read, a wrong `AKAN_SEARCH_ENABLED`
or `AKAN_SEARCH_TOKENIZER`, and a declaration a start refuses, such as an endpoint with no `.exec()` or no guards, or one
path declared twice. The line for a missing secret value now names the app and the environment.

Behind a gateway the same line ends the gateway. It started the replica again and again, up to every 30 seconds, for an
env that could not change. A replica that refuses while another one serves is still started again.

An env file of a build that throws as it is loaded, such as
`if (!process.env.SHOP_TOKEN) throw new Error("SHOP_TOKEN is not set")`, is named in that line with its message. Where
the message holds the value of an environment variable, its name stands there instead.

An error in the code of the app keeps its stack. Behind a gateway that stack was lost, and is logged now.

`AKAN_DATABASE_MODE` and `AKAN_ENV_PROFILE` are refused without quoting what they hold.

API-compatible: `start()` of `AkanApp` ends the process on such a refusal, where it rejected and the process ended on the
unhandled rejection. Nothing is removed.
