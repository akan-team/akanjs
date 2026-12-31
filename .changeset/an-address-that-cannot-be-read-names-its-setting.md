---
"akanjs": patch
---

fix: a `REDIS_URI` or `POSTGRES_URL` that cannot be read is told in one line

A password with a sign such as `/`, `#` or `%` in it ends the address there unless it is percent-encoded. The start said
"Invalid URL" then. It names the setting now, and says how such a sign is written: `%2F`, `%23`, `%25`.

Where a database cannot be reached, the line names its host and port if the address can be read in one way only, and the
setting alone otherwise. Several hosts are named where each has its port.
