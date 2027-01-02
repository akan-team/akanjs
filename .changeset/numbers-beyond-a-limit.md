---
"akanjs": patch
"@akanjs/devkit": patch
---

Settings with a very large number, and an interval with a fraction, do what they say.

- An `interval` whose milliseconds are no whole number, such as `interval(86_400_000 / 7)`, runs on Redis as it does on SQLite. Redis refused its turn every time, so the job never ran, and each period logged an error. One under five seconds did run, with a warning every time.
- `AKAN_CHECK_LIMIT_MINUTES` over 35,791, the longest a timer can wait, stopped the type check, `bun lint` or `bun fmt` as it started. It now gives them that long.
- `AKAN_UPSTREAM_WAIT_MS` over the same 24.8 days had a page's own requests to its server refused at once whenever every place was taken.
- The idle time after which `akan start` lets go of its builder may be as long as one likes. Over 24.8 days, the builder was let go as soon as it was ready.
